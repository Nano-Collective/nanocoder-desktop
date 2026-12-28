import test from 'ava';
import {
	type ArchivedState,
	archivedRows,
	createArchivedChats,
} from '@/renderer/archived-chats-controller';
import type {DesktopApi} from '@/shared/desktop-api';
import type {
	IpcResult,
	ProjectEvent,
	ProjectInfo,
	ThreadInfo,
} from '@/shared/ipc';

const project: ProjectInfo = {
	id: 'tide',
	displayName: 'Tide',
	scope: 'project',
	canonicalRoot: '/fixture/tide',
	sessionCwd: '/fixture/tide',
	trusted: false,
	defaultMode: 'normal',
	availability: 'missing',
	createdAt: '2026-12-01T00:00:00Z',
	lastOpenedAt: '2026-12-01T00:00:00Z',
};
const chat: ThreadInfo = {
	id: 'one',
	projectId: project.id,
	title: 'Import a customer CSV',
	nanocoderSessionId: null,
	archiveState: 'archived',
	runState: 'ready',
	lastActivityAt: '2026-12-14T12:00:00Z',
	sessionCwd: project.sessionCwd,
	mode: 'normal',
	viewOnlyReason: null,
};
const active: ThreadInfo = {...chat, archiveState: 'active'};
const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const unavailable: IpcResult<never> = {
	ok: false,
	error: {code: 'UNAVAILABLE', message: 'unavailable', retryable: true},
};

function fixture(projectIds = [project.id]) {
	let state: ArchivedState = {lists: new Map()};
	let listen: ((event: ProjectEvent) => void) | undefined;
	const bridge: Pick<
		DesktopApi,
		'listThreads' | 'archiveThread' | 'onProjectEvent'
	> = {
		listThreads: async () => ok([chat]),
		archiveThread: async () => ok(active),
		onProjectEvent: callback => {
			listen = callback;
			return () => {
				listen = undefined;
			};
		},
	};
	const model = createArchivedChats({
		bridge,
		projectIds,
		onChange: next => {
			state = next;
		},
	});
	return {
		model,
		bridge,
		state: () => state,
		emit: (event: ProjectEvent) => listen?.(event),
	};
}

test('CHAT-03 archived chats sort by activity across projects and search only titles and project names', t => {
	const solo: ProjectInfo = {
		...project,
		id: 'solo',
		scope: 'standalone',
		displayName: 'Standalone',
	};
	const latest = {
		...chat,
		id: 'two',
		projectId: solo.id,
		lastActivityAt: '2026-12-14T09:00:00-05:00',
	};
	const lists = new Map([
		[project.id, [chat]],
		[solo.id, [latest]],
	]);
	const find = (query = '', scope = '') =>
		archivedRows([project, solo], lists, query, scope);
	t.deepEqual(
		find().rows.map(row => row.thread),
		[latest, chat],
	);
	t.deepEqual(find('  standalone CSV '), {
		count: 2,
		rows: [{project: solo, thread: latest}],
	});
	t.deepEqual(find('cSv', project.id).rows, [{project, thread: chat}]);
	t.deepEqual(find('standalone', project.id).rows, []);
	t.deepEqual(find('fixture').rows, []);
	t.is(archivedRows([project], lists, '', '').count, 1);
});

test('CHAT-03 load only archived rows owned by each project, retry failures without losing other results', async t => {
	const f = fixture([project.id, 'solo']);
	const calls: unknown[] = [];
	f.bridge.listThreads = async request => {
		calls.push(request);
		if (request.projectId === 'solo') return unavailable;
		return ok([
			chat,
			{...active, id: 'two'},
			{...chat, projectId: 'elsewhere'},
		]);
	};
	await f.model.load();
	t.deepEqual(calls, [
		{projectId: project.id, archiveState: 'archived'},
		{projectId: 'solo', archiveState: 'archived'},
	]);
	t.deepEqual(f.state().lists.get(project.id), [chat]);
	t.is(f.state().lists.get('solo'), null);
	const solo = {...chat, id: 'two', projectId: 'solo'};
	f.bridge.listThreads = async ({projectId}) => {
		t.is(projectId, 'solo');
		return ok([solo]);
	};
	await f.model.load();
	t.deepEqual(f.state().lists.get('solo'), [solo]);
	t.deepEqual(f.state().lists.get(project.id), [chat]);
});

test('CHAT-03 events win over an older list; removal and closing Settings invalidate in-flight reads', async t => {
	const f = fixture();
	const projectId = project.id;
	const loading = f.model.load();
	f.emit({type: 'thread-removed', projectId, threadId: chat.id, sequence: 2});
	f.emit({type: 'thread', projectId, thread: chat, sequence: 1});
	f.emit({
		type: 'thread',
		projectId,
		thread: {...chat, projectId: 'other'},
		sequence: 3,
	});
	await loading;
	t.deepEqual(f.state().lists.get(projectId), []);
	f.emit({type: 'thread', projectId, thread: chat, sequence: 4});
	t.deepEqual(f.state().lists.get(projectId), [chat]);
	f.emit({type: 'project-removed', projectId, sequence: 5});
	f.emit({type: 'thread', projectId, thread: chat, sequence: 6});
	t.deepEqual(f.state().lists.get(projectId), []);

	const closing = fixture();
	const read = closing.model.load();
	closing.model.dispose();
	const closed = closing.state();
	await read;
	t.is(closing.state(), closed);
});

test('CHAT-13 restore only a listed chat once, keep failures retryable, and accept main’s Undo event', async t => {
	const f = fixture();
	const calls: unknown[] = [];
	f.bridge.archiveThread = async request => {
		calls.push(request);
		return calls.length === 1 ? unavailable : ok(active);
	};
	await f.model.load();
	t.false(await f.model.restore({...chat, projectId: 'other'}));
	t.false(await f.model.restore({...chat, id: 'unknown'}));
	const restore = f.model.restore(chat);
	t.is(f.state().pending, chat);
	t.false(await f.model.restore(chat));
	t.false(await restore);
	t.is(f.state().failed, chat);
	t.deepEqual(f.state().lists.get(project.id), [chat]);
	const retry = f.model.restore(chat);
	f.emit({type: 'thread', projectId: project.id, thread: active, sequence: 1});
	t.true(await retry);
	t.is(f.state().failed, undefined);
	t.is(f.state().pending, undefined);
	t.false(await f.model.restore(chat));
	const expected = {projectId: project.id, threadId: chat.id, archived: false};
	t.deepEqual(calls, [expected, expected]);
	t.deepEqual(f.state().lists.get(project.id), []);
	f.emit({type: 'thread', projectId: project.id, thread: chat, sequence: 3});
	t.deepEqual(f.state().lists.get(project.id), [chat]);
	t.true(await f.model.restore(chat));
	t.deepEqual(f.state().lists.get(project.id), []);
});

test('CHAT-13 no false success for mismatched or stale restore replies', async t => {
	const f = fixture();
	await f.model.load();
	f.bridge.archiveThread = async () => ok({...active, projectId: 'other'});
	t.false(await f.model.restore(chat));
	t.deepEqual(f.state().lists.get(project.id), [chat]);
	f.bridge.archiveThread = async () => ok(active);
	const restore = f.model.restore(chat);
	const newer = {...chat, title: 'Changed'};
	f.emit({type: 'thread', projectId: project.id, thread: newer, sequence: 1});
	t.false(await restore);
	t.deepEqual(f.state().lists.get(project.id), [newer]);
	const late = f.model.restore(newer);
	f.model.dispose();
	const closed = f.state();
	t.false(await late);
	t.is(f.state(), closed);
});
