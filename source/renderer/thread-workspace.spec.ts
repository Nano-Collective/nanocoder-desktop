import test from 'ava';
import {
	createThreadWorkspace,
	type ThreadWorkspaceState,
} from '@/renderer/thread-workspace';
import type {
	IpcResult,
	ProjectEvent,
	ThreadInfo,
	ThreadRequest,
	ThreadSnapshot,
	TurnResult,
	UiState,
	WorkspaceRequests,
} from '@/shared/ipc';

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const row = (id: string, projectId = 'project-a'): ThreadInfo => ({
	id,
	projectId,
	title: id,
	archiveState: 'active',
	nanocoderSessionId: 'actual-session',
	mode: 'normal',
	sessionCwd: '/fixture',
	runState: 'ready',
	viewOnlyReason: null,
	lastActivityAt: '2026-10-30T14:00:00.000Z',
});
const snap = (id: string, projectId = 'project-a'): ThreadSnapshot => ({
	thread: row(id, projectId),
	events: [],
	sequence: 0,
	replaying: false,
});
const ui = (
	projectId = 'project-a',
	threadId: string | null = 'a',
): UiState => ({
	window: {width: 1240, height: 900, x: null, y: null, maximised: false},
	activeProjectId: projectId,
	activeThreadId: threadId,
	openThreadIds: threadId ? [threadId] : [],
	inspector: null,
	bottomPanel: null,
});
const deferred = <T>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {resolve, promise};
};

function fixture() {
	const calls: unknown[] = [];
	const changes: ThreadWorkspaceState[] = [];
	const timers: {callback(): void; cancelled: boolean}[] = [];
	let listener: ((event: ProjectEvent) => void) | undefined;
	let count = 0;
	const rows = [row('a'), row('b', 'project-b')];
	const uncached = new Set<string>();
	const bridge = {
		listThreads: async (request: WorkspaceRequests['listThreads']) => {
			calls.push(['list', request]);
			return ok(
				rows.filter(
					row =>
						row.projectId === request.projectId &&
						row.archiveState === request.archiveState,
				),
			);
		},
		getUiState: async (
			_request: Record<string, never>,
		): Promise<IpcResult<UiState>> => {
			calls.push(['ui']);
			return ok(ui());
		},
		createThread: async (request: WorkspaceRequests['createThread']) => {
			calls.push(['create', request]);
			const created = {
				...row(`new-${++count}`, request.projectId),
				nanocoderSessionId: null,
				runState: 'new' as const,
			};
			rows.push(created);
			return ok(created);
		},
		getThreadSnapshot: async (request: ThreadRequest) => {
			calls.push(['snapshot', request]);
			const thread =
				rows.find(
					row =>
						row.id === request.threadId && row.projectId === request.projectId,
				) ?? row(request.threadId, request.projectId);
			return ok({
				...snap(request.threadId, request.projectId),
				...(uncached.has(thread.id) && {historyUnloaded: true as const}),
				thread,
			});
		},
		openThread: async (request: ThreadRequest) => {
			calls.push(['open', request]);
			return ok(snap(request.threadId, request.projectId));
		},
		promptThread: async (
			request: WorkspaceRequests['promptThread'],
		): Promise<IpcResult<TurnResult>> => {
			calls.push(['prompt', request]);
			return ok({stopReason: 'end_turn'});
		},
		cancelThread: async (request: ThreadRequest): Promise<IpcResult<null>> => {
			calls.push(['cancel', request]);
			return ok(null);
		},
		answerThreadPermission: async (
			request: WorkspaceRequests['answerThreadPermission'],
		): Promise<IpcResult<null>> => {
			calls.push(['answer', request]);
			return ok(null);
		},
		renameThread: async (request: WorkspaceRequests['renameThread']) =>
			ok({...row(request.threadId, request.projectId), title: request.title}),
		setThreadMode: async (request: WorkspaceRequests['setThreadMode']) => {
			calls.push(['mode', request]);
			return ok({
				...(rows.find(
					thread =>
						thread.id === request.threadId &&
						thread.projectId === request.projectId,
				) ?? row(request.threadId, request.projectId)),
				mode: request.mode,
			});
		},
		archiveThread: async (request: WorkspaceRequests['archiveThread']) =>
			ok({
				...row(request.threadId, request.projectId),
				archiveState: request.archived
					? ('archived' as const)
					: ('active' as const),
			}),
		removeThread: async (_request: ThreadRequest) => ok(null),
		deleteThreadHistory: async (_request: ThreadRequest) =>
			ok({status: 'cancelled' as const}),
		onProjectEvent: (callback: (event: ProjectEvent) => void) => {
			listener = callback;
			return () => {
				listener = undefined;
			};
		},
	};
	const model = createThreadWorkspace({
		bridge,
		onChange: state => changes.push(state),
		clock: {
			schedule(callback) {
				const timer = {callback, cancelled: false};
				timers.push(timer);
				return () => {
					timer.cancelled = true;
				};
			},
		},
	});
	return {
		model,
		bridge,
		calls,
		changes,
		timers,
		rows,
		uncached,
		emit: (event: ProjectEvent) => listener?.(event),
	};
}

test('CHAT-17 a side workspace creates its own thread without selecting it in the main editor', async t => {
	const {model, calls} = fixture();
	await model.selectProject('project-a', true);
	t.true(await model.create());
	t.deepEqual(
		calls.filter(call => Array.isArray(call) && call[0] === 'create'),
		[['create', {projectId: 'project-a', sideChat: true}]],
	);
	t.is(model.getState().workspace.activeThreadId, 'new-1');
});

test('CHAT-03 a late history check cannot replace a new chat chosen while opening a project', async t => {
	const {model, bridge} = fixture();
	const started = deferred<void>();
	const release = deferred<void>();
	const read = bridge.getThreadSnapshot;
	bridge.getThreadSnapshot = async request => {
		if (request.threadId === 'a') {
			started.resolve();
			await release.promise;
		}
		return read(request);
	};
	const opening = model.selectProject('project-a');
	await started.promise;
	t.true(await model.create());
	model.setDraft('keep this draft');
	release.resolve();
	await opening;
	t.is(model.getState().workspace.activeThreadId, 'new-1');
	t.is(model.getDraft(), 'keep this draft');
});

test('CHAT-17 switching chats permits an independent send and keeps both drafts and results scoped', async t => {
	const {model, bridge} = fixture();
	const first = deferred<IpcResult<TurnResult>>();
	await model.selectProject('project-a');
	bridge.promptThread = request =>
		request.threadId === 'a'
			? first.promise
			: Promise.resolve(ok({stopReason: 'end_turn'}));
	model.setDraft('first');
	const sending = model.send();
	model.setDraft('next for first');
	t.true(await model.create());
	model.setDraft('second');
	t.deepEqual(await model.send(), ok({stopReason: 'end_turn'}));
	model.setDraft('next for second');
	first.resolve(ok({stopReason: 'cancelled'}));
	t.deepEqual(await sending, ok({stopReason: 'cancelled'}));
	t.is(model.getDraft(), 'next for second');
	t.deepEqual(model.getState().conversation.turn, ok({stopReason: 'end_turn'}));
	t.true(await model.open('a'));
	t.is(model.getDraft(), 'next for first');
});

test('mode action uses main metadata and preserves a new thread draft without starting a session (CHAT-04 DEC-31)', async t => {
	const {model, calls} = fixture();
	await model.selectProject('empty');
	await model.ensureThread();
	model.setDraft('keep this draft');
	calls.length = 0;
	t.true(await model.setMode('new-1', 'plan'));
	t.is(model.getState().workspace.threads[0]?.mode, 'plan');
	t.is(model.getState().workspace.threads[0]?.nanocoderSessionId, null);
	t.is(model.getState().conversation.draft, 'keep this draft');
	t.deepEqual(calls, [
		['mode', {projectId: 'empty', threadId: 'new-1', mode: 'plan'}],
	]);
});

test('workspace composition flushes content before terminal state answer and cancel while keeping a draft editable and unqueued (CHAT-05, ACP-10)', async t => {
	const {model, bridge, calls, changes, emit} = fixture();
	await model.selectProject('project-a');
	const result = deferred<IpcResult<TurnResult>>();
	bridge.promptThread = request => {
		calls.push(['prompt', request]);
		return result.promise;
	};
	model.setDraft('sent');
	const sending = model.send();
	t.deepEqual(model.getState().conversation.transcript.items, []);
	emit({
		type: 'thread',
		projectId: 'project-a',
		sequence: 1,
		thread: {...row('a'), runState: 'running'},
	});
	emit({
		type: 'turn',
		projectId: 'project-a',
		threadId: 'a',
		sequence: 1,
		events: [
			{type: 'user', text: 'sent'},
			{type: 'text', text: 'before answer'},
		],
	});
	bridge.answerThreadPermission = async request => {
		t.is(
			model.getState().conversation.transcript.items[1]?.text,
			'before answer',
		);
		calls.push(['answer', request]);
		return ok(null);
	};
	t.deepEqual(await model.answer('a', 'request', 'offered'), ok(null));
	emit({
		type: 'turn',
		projectId: 'project-a',
		threadId: 'a',
		sequence: 2,
		events: [{type: 'text', text: ' and cancel'}],
	});
	bridge.cancelThread = async request => {
		t.is(
			model.getState().conversation.transcript.items[1]?.text,
			'before answer and cancel',
		);
		calls.push(['cancel', request]);
		return ok(null);
	};
	t.deepEqual(await model.cancel('a'), ok(null));
	model.setDraft('next draft');
	t.is(await model.send(), null);
	emit({
		type: 'turn',
		projectId: 'project-a',
		threadId: 'a',
		sequence: 3,
		events: [{type: 'metadata', metadata: {usage: {totalTokens: 10}}}],
	});
	emit({
		type: 'thread',
		projectId: 'project-a',
		sequence: 2,
		thread: {...row('a'), lastActivityAt: '2026-10-30T14:01:00.000Z'},
	});
	const terminal = changes.find(
		state =>
			state.workspace.threads[0]?.lastActivityAt === '2026-10-30T14:01:00.000Z',
	);
	t.is(
		terminal?.conversation.transcript.items[1]?.metadata?.usage?.totalTokens,
		10,
	);
	result.resolve(ok({stopReason: 'end_turn'}));
	t.deepEqual(await sending, ok({stopReason: 'end_turn'}));
	t.is(model.getState().conversation.draft, 'next draft');
	t.is(
		calls.filter(call => Array.isArray(call) && call[0] === 'prompt').length,
		1,
	);
});

test('project switches and disposal prevent in-flight command results or callbacks from writing into the replacement view (CHAT-03, ACP-10)', async t => {
	const {model, bridge, changes, timers, emit} = fixture();
	await model.selectProject('project-a');
	t.is(model.getState().workspace.activeThreadId, 'a');
	const result = deferred<IpcResult<TurnResult>>();
	bridge.promptThread = () => result.promise;
	model.setDraft('old');
	const sending = model.send();
	t.deepEqual(model.getState().workspace.promptingThreadIds, ['a']);
	emit({
		type: 'turn',
		projectId: 'project-a',
		threadId: 'a',
		sequence: 1,
		events: [{type: 'text', text: 'pending'}],
	});
	await model.selectProject('project-b');
	const before = changes.length;
	result.resolve({
		ok: false,
		error: {code: 'AGENT_UNAVAILABLE', message: 'old failure', retryable: true},
	});
	t.is(await sending, null);
	t.is(changes.length, before);
	t.deepEqual(model.getState().conversation.transcript.items, []);
	model.dispose();
	const disposed = changes.length;
	for (const timer of timers) timer.callback();
	await model.selectProject('project-a');
	t.deepEqual(await model.answer('b', 'stale', 'offered'), {
		ok: false,
		error: {
			code: 'DENIED',
			message: 'this approval is no longer current',
			retryable: false,
		},
	});
	t.is(await model.cancel('b'), null);
	t.is(changes.length, disposed);
});
