import {realpathSync} from 'node:fs';
import test from 'ava';
import {
	type NanocoderConnection,
	NanocoderFailure,
} from '@/main/nanocoder/acp-client';
import {agentRunRepository} from '@/main/store/agent-runs';
import {threadHistoryFixture} from '@/main/store/fixtures/thread-history';
import type {ProjectOperationLease} from '@/main/threads/project-operations';
import {createResumeCoordinator} from '@/main/threads/thread-resume';
import {createTurnRecorder} from '@/main/threads/thread-turn-recorder';
import type {
	ProjectEvent,
	ProjectInfo,
	ThreadInfo,
	TurnEvent,
} from '@/shared/ipc';

const lease = () =>
	({signal: new AbortController().signal}) as unknown as ProjectOperationLease;
const history: TurnEvent[] = [{type: 'user', text: 'saved prompt'}];

function resumeFixture(t: Parameters<typeof threadHistoryFixture>[0]) {
	const f = threadHistoryFixture(t);
	// The restore check compares canonical paths, and a temp folder is not one where it sits
	// behind a link (macOS) or a short name (Windows).
	const root = realpathSync.native(f.root);
	const events: ProjectEvent[] = [];
	const operations = {
		assertCurrent: () => {},
		runOwnedStep: <T>(_lease: ProjectOperationLease, work: () => Promise<T>) =>
			work(),
	};
	const recorder = createTurnRecorder({
		store: {
			threadHistory: f.repository,
			agentRuns: agentRunRepository(f.database),
		},
		operations,
		onEvent: event => events.push(event),
	});
	t.teardown(() => recorder.dispose());
	const project = {
		id: f.scope.projectId,
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'fixture',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope: 'project',
		createdAt: '',
		lastOpenedAt: '',
	} satisfies ProjectInfo;
	let stored: ThreadInfo = {
		id: f.scope.threadId,
		projectId: f.scope.projectId,
		nanocoderSessionId: f.scope.sessionId,
		title: 'fixture',
		archiveState: 'active',
		runState: 'view-only',
		lastActivityAt: '2026-10-30',
		sessionCwd: root,
		mode: 'normal',
		viewOnlyReason: null,
	};
	const calls: string[] = [];
	const connection = {
		agent: {root},
		resumeSession: async (id: string) => {
			calls.push(`resume ${id}`);
			if (control.resumeError) throw control.resumeError;
			return {session: {id, mode: 'auto-accept'}, history};
		},
	} as unknown as NanocoderConnection;
	const control = {
		resumeError: undefined as Error | undefined,
		detached: false,
	};
	const save = (thread: ThreadInfo) => {
		stored = structuredClone(thread);
		return stored;
	};
	const coordinator = createResumeCoordinator({
		store: {
			retention: {get: () => undefined, set: () => {}},
			threadHistory: f.repository,
		} as never,
		operations,
		supervisor: {getConnection: () => connection},
		recorder,
		getProject: () => project,
		getThread: () => structuredClone(stored),
		updateThread: (_expected, changes) => save({...stored, ...changes(stored)}),
		saveThread: save,
		validateProject: async () => project,
		handoff: async (_lease, thread, _connection, session, source) => {
			calls.push(`handoff ${session.id}`);
			coordinator.prepare(thread.id, session, source);
		},
		attachProject: id => {
			calls.push(`attach ${id}`);
		},
		isAttached: () => !control.detached,
		isDisposed: () => false,
		activeLease: () => undefined,
		runProjectOperation: (async (
			_id: string,
			_kind: string,
			work: (lease: ProjectOperationLease) => unknown,
		) => work(lease())) as never,
	});
	return {
		...f,
		root,
		coordinator,
		recorder,
		events,
		project,
		connection,
		control,
		calls,
		stored: () => stored,
		save,
	};
}

const markers = (f: ReturnType<typeof resumeFixture>) =>
	f.events.flatMap(event =>
		event.type === 'turn' && event.replay ? [event.replay.phase] : [],
	);

test('ACP-17 recovery skips a chat archived since its last session was prepared', async t => {
	const f = resumeFixture(t);
	const thread = f.save({...f.stored(), runState: 'ready'});
	f.coordinator.remember(thread, f.connection);
	f.save({...thread, archiveState: 'archived'});
	await f.coordinator.restore(
		f.project,
		f.connection,
		new AbortController().signal,
		thread.id,
	);
	t.deepEqual(f.calls, [`attach ${f.project.id}`]);
	t.deepEqual(markers(f), []);
});

test('ACP-06 ACP-07 resuming a saved thread replays its history, hands the session over and marks it ready', async t => {
	const f = resumeFixture(t);
	await f.coordinator.resume(
		f.stored(),
		f.connection,
		f.project,
		new AbortController().signal,
		lease(),
		'normal',
	);
	t.deepEqual(markers(f), ['begin', 'complete']);
	t.false(Object.hasOwn(f.coordinator.replay(f.stored().id) ?? {}, 'lease'));
	t.is(f.stored().runState, 'ready');
	t.is(f.stored().mode, 'auto-accept');
	t.is(f.recorder.log(f.stored().id)?.events.length, 1);
	t.true(f.coordinator.isPrepared(f.stored(), f.connection));
	t.is(f.coordinator.preparedSession(f.stored().id)?.source, 'resume');
	t.false(f.coordinator.replaying(f.stored()));
	t.deepEqual(f.calls, [
		`resume ${f.scope.sessionId}`,
		`handoff ${f.scope.sessionId}`,
		`attach ${f.project.id}`,
	]);
});

test('ACP-19 a resume that fails marks the replay failed and drops what was prepared', async t => {
	const f = resumeFixture(t);
	f.coordinator.prepare(f.stored().id, {id: 'old', mode: 'normal'}, 'new');
	f.control.resumeError = new NanocoderFailure('NOT_FOUND', 'gone');
	await t.throwsAsync(
		f.coordinator.resume(
			f.stored(),
			f.connection,
			f.project,
			new AbortController().signal,
			lease(),
			'normal',
		),
		{message: 'gone'},
	);
	t.deepEqual(markers(f), ['begin', 'failed']);
	t.is(f.coordinator.replay(f.stored().id)?.phase, 'failed');
	t.false(f.coordinator.isPrepared(f.stored(), f.connection));
	t.is(f.coordinator.preparedSession(f.stored().id), undefined);
});

test('ACP-06 a resumed session with another id is refused', async t => {
	const f = resumeFixture(t);
	f.connection.resumeSession = async () => ({
		session: {id: 'someone-else', mode: 'normal'},
		history,
	});
	await t.throwsAsync(
		f.coordinator.resume(
			f.stored(),
			f.connection,
			f.project,
			new AbortController().signal,
			lease(),
			'normal',
		),
		{code: 'DENIED'},
	);
	t.is(f.coordinator.replay(f.stored().id)?.phase, 'failed');
	t.is(f.stored().runState, 'view-only');
});

test('CHAT-09 ACP-19 a missing session leaves the thread view-only with the retention reason', t => {
	const f = resumeFixture(t);
	const request = {projectId: f.project.id, threadId: f.stored().id};
	f.save({...f.stored(), runState: 'ready'});
	f.coordinator.markResumeFailure(
		request,
		new NanocoderFailure('NOT_FOUND', 'missing'),
	);
	t.is(f.stored().runState, 'view-only');
	t.regex(f.stored().viewOnlyReason ?? '', /no longer has this chat's history/);
	// A view-only thread keeps the reason it already has.
	const reason = f.stored().viewOnlyReason;
	f.coordinator.markResumeFailure(request, new Error('later'));
	t.is(f.stored().runState, 'view-only');
	t.is(f.stored().viewOnlyReason, reason);
});
