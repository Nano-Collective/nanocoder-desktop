import test from 'ava';
import {createThreadController} from '@/renderer/thread-controller';
import type {
	IpcResult,
	ProjectEvent,
	ThreadInfo,
	ThreadRequest,
	ThreadSnapshot,
	TurnResult,
	WorkspaceRequests,
} from '@/shared/ipc';

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const row = (id: string, projectId = 'project-a'): ThreadInfo => ({
	id,
	projectId,
	nanocoderSessionId: null,
	title: id,
	archiveState: 'active',
	runState: 'new',
	lastActivityAt: '2026-10-30T14:00:00.000Z',
	sessionCwd: '/fixture',
	mode: 'normal',
	viewOnlyReason: null,
});
const snap = (id: string, sequence = 0): ThreadSnapshot => ({
	thread: row(id),
	sequence,
	replaying: false,
	events: sequence ? [{type: 'text', text: `prefix ${sequence}`}] : [],
});
const deferred = <T>() => {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return {promise, resolve, reject};
};

function fixture() {
	let listener: ((event: ProjectEvent) => void) | undefined;
	const calls: unknown[] = [];
	const delivered: Array<
		| {type: 'snapshot'; value: ThreadSnapshot}
		| {type: 'turn'; value: Extract<ProjectEvent, {type: 'turn'}>}
	> = [];
	const removed: string[] = [];
	const timers: Array<{run: () => void; delay: number; cleared: boolean}> = [];
	const bridge = {
		listThreads: async (request: {
			projectId: string;
			archiveState: 'active' | 'archived';
		}) => {
			calls.push(['list', request]);
			return ok<ThreadInfo[]>([]);
		},
		createThread: async (request: {projectId: string}) => {
			calls.push(['create', request]);
			return ok(row('created', request.projectId));
		},
		openThread: async (request: ThreadRequest) => {
			calls.push(['open', request]);
			return ok(snap(request.threadId));
		},
		getThreadSnapshot: async (request: ThreadRequest) => {
			calls.push(['snapshot', request]);
			return ok(snap(request.threadId));
		},
		renameThread: async (request: ThreadRequest & {title: string}) => {
			calls.push(['rename', request]);
			return ok({
				...row(request.threadId, request.projectId),
				title: request.title,
			});
		},
		setThreadMode: async (request: WorkspaceRequests['setThreadMode']) => {
			calls.push(['mode', request]);
			return ok({
				...row(request.threadId, request.projectId),
				mode: request.mode,
			});
		},
		archiveThread: async (request: ThreadRequest & {archived: boolean}) => {
			calls.push(['archive', request]);
			return ok({
				...row(request.threadId, request.projectId),
				archiveState: request.archived
					? ('archived' as const)
					: ('active' as const),
			});
		},
		removeThread: async (request: ThreadRequest) => {
			calls.push(['remove', request]);
			return ok(null);
		},
		deleteThreadHistory: async (
			request: ThreadRequest,
		): Promise<IpcResult<{status: 'deleted' | 'cancelled'}>> => {
			calls.push(['delete-history', request]);
			return ok({status: 'cancelled'});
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
		onProjectEvent: (callback: (event: ProjectEvent) => void) => {
			listener = callback;
			return () => {
				listener = undefined;
			};
		},
	};
	const controller = createThreadController({
		bridge,
		onChange: () => undefined,
		onSnapshot: value => delivered.push({type: 'snapshot', value}),
		onTurn: value => delivered.push({type: 'turn', value}),
		onRemoved: id => removed.push(id),
		setTimeout: (run, delay) => {
			const timer = {run, delay, cleared: false};
			timers.push(timer);
			return () => {
				timer.cleared = true;
			};
		},
	});
	return {
		bridge,
		calls,
		timers,
		controller,
		delivered,
		removed,
		emit: (event: ProjectEvent) => listener?.(event),
	};
}

test('mode action waits for main without optimism or a session and honours native cancellation (DEC-31 CHAT-04)', async t => {
	const {bridge, controller, calls} = fixture();
	await controller.selectProject('project-a');
	await controller.create();
	calls.length = 0;
	const result = deferred<IpcResult<ThreadInfo>>();
	bridge.setThreadMode = request => {
		calls.push(['mode', request]);
		return result.promise;
	};
	const pending = controller.setMode('created', 'yolo');
	t.true(controller.getState().pending);
	t.is(controller.getState().threads[0]?.mode, 'normal');
	t.false(await controller.setMode('created', 'plan'));
	t.deepEqual(calls, [
		['mode', {projectId: 'project-a', threadId: 'created', mode: 'yolo'}],
	]);
	result.resolve(ok(row('created')));
	t.true(await pending);
	t.is(controller.getState().threads[0]?.mode, 'normal');
	t.false(controller.getState().pending);
});

test('newer main metadata, removal, project switches and disposal win over late mode results (CHAT-17 DEC-31)', async t => {
	for (const change of ['metadata', 'remove', 'project', 'dispose']) {
		const {bridge, controller, emit} = fixture();
		await controller.selectProject('project-a');
		await controller.create();
		const result = deferred<IpcResult<ThreadInfo>>();
		bridge.setThreadMode = () => result.promise;
		const pending = controller.setMode('created', 'yolo');
		if (change === 'metadata')
			emit({
				type: 'thread',
				projectId: 'project-a',
				sequence: 10,
				thread: {...row('created'), mode: 'normal', title: 'fresh main row'},
			});
		if (change === 'remove')
			emit({
				type: 'thread-removed',
				projectId: 'project-a',
				sequence: 10,
				threadId: 'created',
			});
		if (change === 'project') await controller.selectProject('project-b');
		if (change === 'dispose') controller.dispose();
		result.resolve(ok({...row('created'), mode: 'yolo'}));
		t.is(await pending, change === 'metadata');
		t.false(
			controller.getState().threads.some(thread => thread.mode === 'yolo'),
		);
	}
});

test('thread commands capture desktop ownership without inventing content or blocking selection and approval/cancel (CHAT-03, CHAT-06, ACP-10)', async t => {
	const {bridge, controller, calls, delivered, emit} = fixture();
	await controller.selectProject('project-a');
	await controller.create();
	await controller.read('created');
	calls.length = 0;
	delivered.length = 0;
	const result = deferred<IpcResult<TurnResult>>();
	const cancellation = deferred<IpcResult<null>>();
	bridge.promptThread = request => {
		calls.push(['prompt', request]);
		return result.promise;
	};
	bridge.cancelThread = request => {
		calls.push(['cancel', request]);
		return cancellation.promise;
	};
	const sending = controller.prompt('created', 'captured text');
	t.deepEqual(controller.getState().promptingThreadIds, ['created']);
	t.false(controller.getState().pending);
	emit({
		type: 'thread',
		projectId: 'project-a',
		sequence: 1,
		thread: row('peer'),
	});
	t.true(await controller.read('peer'));
	const cancelling = controller.cancel('created');
	t.deepEqual(controller.getState().cancellingThreadIds, ['created']);
	t.deepEqual(
		await controller.answer('created', 'request-a', 'offered-a'),
		ok(null),
	);
	t.deepEqual(calls, [
		[
			'prompt',
			{projectId: 'project-a', threadId: 'created', text: 'captured text'},
		],
		['snapshot', {projectId: 'project-a', threadId: 'peer'}],
		['cancel', {projectId: 'project-a', threadId: 'created'}],
		[
			'answer',
			{
				projectId: 'project-a',
				threadId: 'created',
				requestId: 'request-a',
				optionId: 'offered-a',
			},
		],
	]);
	t.deepEqual(delivered, [{type: 'snapshot', value: snap('peer')}]);
	cancellation.resolve(ok(null));
	t.deepEqual(await cancelling, ok(null));
	t.deepEqual(controller.getState().cancellingThreadIds, []);
	t.deepEqual(controller.getState().promptingThreadIds, ['created']);
	result.resolve(ok({stopReason: 'end_turn'}));
	t.deepEqual(await sending, ok({stopReason: 'end_turn'}));
	t.deepEqual(controller.getState().promptingThreadIds, []);
	t.is(controller.getState().activeThreadId, 'peer');
	t.is(
		controller.getState().threads.find(thread => thread.id === 'created')
			?.runState,
		'new',
	);
});

test('unknown disposed archived view-only empty and metadata-pending prompts refuse without blocking scoped cancel or answers (CHAT-06, ACP-10)', async t => {
	const {bridge, controller, calls, emit} = fixture();
	t.is(await controller.prompt('missing', 'text'), null);
	t.is(await controller.cancel('missing'), null);
	t.is(await controller.answer('missing', 'request', 'option'), null);
	t.deepEqual(calls, []);
	await controller.selectProject('project-a');
	await controller.create();
	emit({
		type: 'thread',
		projectId: 'project-a',
		sequence: 1,
		thread: {...row('archive'), archiveState: 'archived'},
	});
	emit({
		type: 'thread',
		projectId: 'project-a',
		sequence: 2,
		thread: {
			...row('view'),
			runState: 'view-only',
			viewOnlyReason: 'no history',
		},
	});
	calls.length = 0;
	for (const [id, text] of [
		['created', ' \n '],
		['missing', 'text'],
		['archive', 'text'],
		['view', 'text'],
	]) {
		t.is(await controller.prompt(id, text), null);
	}
	t.is(await controller.cancel('missing'), null);
	t.is(await controller.answer('missing', 'request', 'option'), null);
	t.deepEqual(calls, []);
	const pending = deferred<IpcResult<ThreadSnapshot>>();
	bridge.openThread = () => pending.promise;
	const opening = controller.open('created');
	t.is(await controller.prompt('created', 'text'), null);
	t.deepEqual(await controller.cancel('created'), ok(null));
	t.deepEqual(
		await controller.answer('created', 'request', 'option'),
		ok(null),
	);
	pending.resolve(ok(snap('created')));
	t.true(await opening);
	t.deepEqual(calls, [
		['cancel', {projectId: 'project-a', threadId: 'created'}],
		[
			'answer',
			{
				projectId: 'project-a',
				threadId: 'created',
				requestId: 'request',
				optionId: 'option',
			},
		],
	]);
	controller.dispose();
	t.is(await controller.prompt('created', 'text'), null);
	t.is(await controller.cancel('created'), null);
	t.is(await controller.answer('created', 'request', 'option'), null);
	t.is(calls.length, 2);
});

test('a project permits one local prompt per thread and deduplicates each pending cancel and exact approval answer (CHAT-06, ACP-10)', async t => {
	const {bridge, controller, calls, emit} = fixture();
	await controller.selectProject('project-a');
	await controller.create();
	emit({
		type: 'thread',
		projectId: 'project-a',
		sequence: 1,
		thread: row('peer'),
	});
	const result = deferred<IpcResult<TurnResult>>();
	const action = deferred<IpcResult<null>>();
	bridge.promptThread = request => {
		calls.push(['prompt', request]);
		return result.promise;
	};
	bridge.cancelThread = request => {
		calls.push(['cancel', request]);
		return action.promise;
	};
	bridge.answerThreadPermission = request => {
		calls.push(['answer', request]);
		return request.requestId === 'request-a'
			? action.promise
			: Promise.resolve(ok(null));
	};
	calls.length = 0;
	const sending = controller.prompt('created', 'first');
	t.is(await controller.prompt('created', 'duplicate'), null);
	const peer = controller.prompt('peer', 'independent');
	t.deepEqual(controller.getState().promptingThreadIds, ['created', 'peer']);
	t.is(await controller.prompt('peer', 'duplicate'), null);
	const cancelling = controller.cancel('created');
	t.is(await controller.cancel('created'), null);
	const answering = controller.answer('created', 'request-a', 'offered');
	t.is(await controller.answer('created', 'request-a', 'different'), null);
	t.deepEqual(
		await controller.answer('created', 'request-b', 'offered'),
		ok(null),
	);
	t.is(calls.length, 5);
	action.resolve(ok(null));
	result.resolve(ok({stopReason: 'cancelled'}));
	await Promise.all([sending, cancelling, answering]);
	t.deepEqual(await peer, ok({stopReason: 'cancelled'}));
	t.deepEqual(controller.getState().promptingThreadIds, []);
	t.deepEqual(controller.getState().cancellingThreadIds, []);
});

for (const transition of ['switch', 'remove', 'dispose']) {
	test(`pending turn-command replies cannot re-enter state after ${transition} (CHAT-03, ACP-10)`, async t => {
		const {bridge, controller, delivered, emit} = fixture();
		await controller.selectProject('project-a');
		await controller.create();
		const result = deferred<IpcResult<TurnResult>>();
		const action = deferred<IpcResult<null>>();
		bridge.promptThread = () => result.promise;
		bridge.cancelThread = () => action.promise;
		bridge.answerThreadPermission = () => action.promise;
		const pending = [
			controller.prompt('created', 'old text'),
			controller.cancel('created'),
			controller.answer('created', 'old request', 'offered'),
		];
		if (transition === 'switch') await controller.selectProject('project-b');
		else if (transition === 'remove')
			emit({
				type: 'thread-removed',
				projectId: 'project-a',
				threadId: 'created',
				sequence: 1,
			});
		else controller.dispose();
		const before = controller.getState();
		result.resolve({
			ok: false,
			error: {code: 'DENIED', message: 'obsolete failure', retryable: false},
		});
		action.resolve(ok(null));
		t.deepEqual(await Promise.all(pending), [null, null, null]);
		t.deepEqual(controller.getState(), before);
		t.deepEqual(delivered, []);
	});
}
