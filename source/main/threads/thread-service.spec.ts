import {randomUUID} from 'node:crypto';
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout} from 'node:timers/promises';
import test, {type ExecutionContext} from 'ava';
import {projectUnavailable} from '@/main/controls/workspace-controls';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ConnectOptions,
	type NanocoderConnection,
	NanocoderFailure,
} from '@/main/nanocoder/acp-client';
import {FakeClock} from '@/main/nanocoder/fixtures/fake-clock';
import {fakeEvents, fakeRuntime} from '@/main/nanocoder/fixtures/fake-project';
import {connectProject} from '@/main/nanocoder/open-project';
import {ProjectSupervisor} from '@/main/nanocoder/supervisor';
import {createStandaloneWorkspace} from '@/main/projects/standalone';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {createThreadService} from '@/main/threads/thread-service';
import type {
	PermissionRequestInfo,
	ProjectEvent,
	ProjectInfo,
	ThreadInfo,
	ThreadUndoOffer,
	TurnEvent,
} from '@/shared/ipc';

const discoveryRow = (cwd: string, sessionId = 'discovered-session') => ({
	sessionId,
	cwd,
	title: 'saved import candidate',
	updatedAt: '2026-10-29T12:00:00.000Z',
});

async function discoveryFixture(t: ExecutionContext, mode?: string) {
	const f = await fixture(t, true);
	if (mode)
		writeFileSync(path.join(f.project.canonicalRoot, '.fake-nanocoder'), mode);
	await f.supervisor.ensureProcess(f.project);
	const connection = f.supervisor.getConnection(f.project.id);
	const drained = deferred<void>();
	const write = connection.stderr.write;
	// The last request of each probe is its bare name, and the probes run side by side.
	const check = () => {
		const seen = new Set(
			fakeEvents(connection.stderr.lines()).map(e => e.method),
		);
		if (
			['renameSession', 'timeline/list', 'pinSession'].every(m => seen.has(m))
		)
			drained.resolve();
	};
	connection.stderr.write = chunk => {
		write.call(connection.stderr, chunk);
		check();
	};
	check();
	try {
		await drained.promise;
	} finally {
		connection.stderr.write = write;
	}
	return {...f, connection};
}

async function importableFixture(
	t: ExecutionContext,
	sessionId = 'fake-session',
	mode?: string,
) {
	const f = await discoveryFixture(t, mode);
	f.connection.listSessions = async () => ({
		sessions: [
			{
				...discoveryRow(f.project.canonicalRoot, sessionId),
				mode: 'yolo',
				content: 'must not become imported metadata',
			},
		],
	});
	t.is(
		(await f.service.discoverSessions({projectId: f.project.id}))[0]?.id,
		sessionId,
	);
	return f;
}

for (const mode of ['normal', 'auto-accept', 'plan', 'architect'] as const) {
	test(`ACP-18 DEC-31 imported ${mode} default resumes and confirms that mode before the first explicit prompt`, async t => {
		const f = await importableFixture(t, 'fake-session', 'reported-usage');
		f.store.projects.save({...f.project, defaultMode: mode});
		const imported = await f.service.importSession({
			projectId: f.project.id,
			sessionId: 'fake-session',
		});
		t.is(imported.mode, mode);
		const scope = {projectId: f.project.id, threadId: imported.id};
		const opened = await f.service.openThread(scope);
		t.is(opened.thread.nanocoderSessionId, 'fake-session');
		t.is(opened.thread.mode, mode);
		const requests = () =>
			fakeEvents(f.connection.stderr.lines()).filter(
				e => typeof e.method === 'string' && e.method.startsWith('session/'),
			);
		// The reply and the request log use separate pipes, so the log can arrive last.
		const logged = async (count: number) => {
			while (requests().length < count) await setTimeout(5);
		};
		await logged(2);
		t.deepEqual(requests(), [
			{
				method: 'session/resume',
				params: {
					sessionId: 'fake-session',
					cwd: f.project.canonicalRoot,
					mcpServers: [],
				},
			},
			{
				method: 'session/set_mode',
				params: {sessionId: 'fake-session', modeId: mode},
			},
		]);
		await f.service.promptThread({...scope, text: 'explicit imported prompt'});
		await logged(3);
		t.deepEqual(
			requests().map(e => e.method),
			['session/resume', 'session/set_mode', 'session/prompt'],
		);
	});
}

test('ACP-18 cross-owner import refuses without leaking a title or rewriting either owner', async t => {
	const f = await importableFixture(t);
	const otherRoot = path.join(f.root, 'other-project');
	mkdirSync(otherRoot);
	const other = {
		...f.project,
		id: randomUUID(),
		canonicalRoot: otherRoot,
		sessionCwd: otherRoot,
	};
	f.store.projects.save(other);
	const known = seed(other, {
		nanocoderSessionId: 'fake-session',
		title: 'private foreign title',
	});
	f.store.threads.save(known);
	t.deepEqual(await f.service.discoverSessions({projectId: f.project.id}), []);
	const error = await t.throwsAsync(
		f.service.importSession({
			projectId: f.project.id,
			sessionId: 'fake-session',
		}),
		{code: 'DENIED'},
	);
	t.false(error?.message.includes(known.title));
	t.deepEqual(f.store.threads.get(other.id, known.id), known);
	t.deepEqual(f.store.threads.list(f.project.id, 'active'), []);
});

test('ACP-18 import requires current cached proof and cannot use an arbitrary or failed-refresh ID', async t => {
	const f = await importableFixture(t);
	await t.throwsAsync(
		f.service.importSession({projectId: f.project.id, sessionId: 'arbitrary'}),
		{code: 'DENIED'},
	);
	f.connection.listSessions = async () => {
		throw new Error('private failure');
	};
	t.deepEqual(await f.service.discoverSessions({projectId: f.project.id}), []);
	await t.throwsAsync(
		f.service.importSession({
			projectId: f.project.id,
			sessionId: 'fake-session',
		}),
		{code: 'UNAVAILABLE'},
	);
	t.deepEqual(f.store.threads.list(f.project.id, 'active'), []);
});

for (const change of ['outside', 'missing'] as const) {
	test(`ACP-18 import revalidates the originally listed cwd after its symlink becomes ${change}`, async t => {
		const f = await discoveryFixture(t);
		const alias = path.join(f.root, 'reported-cwd');
		symlinkSync(f.project.canonicalRoot, alias, 'junction');
		f.connection.listSessions = async () => ({
			sessions: [discoveryRow(alias, 'fake-session')],
		});
		t.is(
			(await f.service.discoverSessions({projectId: f.project.id})).length,
			1,
		);
		unlinkSync(alias);
		if (change === 'outside') symlinkSync(f.root, alias, 'junction');
		const diagnostics = f.connection.stderr.lines();
		await t.throwsAsync(
			f.service.importSession({
				projectId: f.project.id,
				sessionId: 'fake-session',
			}),
			{code: change === 'outside' ? 'OUTSIDE_ROOT' : 'DENIED'},
		);
		t.deepEqual(f.store.threads.list(f.project.id, 'active'), []);
		t.deepEqual(f.connection.stderr.lines(), diagnostics);
	});
}

for (const outcome of ['failed', 'cancelled'] as const) {
	test(`SUB-05 explicit owning ${outcome} metadata is not replaced by a normal prompt stop`, async t => {
		const f = await fixture(t, true);
		const thread = await f.service.createThread({projectId: f.project.id});
		const request = {projectId: f.project.id, threadId: thread.id};
		await f.supervisor.ensureProcess(f.project);
		f.supervisor.getConnection(f.project.id).prompt = async sessionId => {
			f.notifyBatch(sessionId, [
				{
					type: 'tool',
					id: 'unfinished-root',
					status: 'in_progress',
					delegation: {role: 'explore', history: false},
				},
			]);
			return {stopReason: 'end_turn', metadata: {outcome}};
		};
		await f.service.promptThread({...request, text: 'private prompt'});
		const expected = outcome === 'cancelled' ? 'interrupted' : 'failed';
		const history = f.store.threadHistory.read({
			...request,
			sessionId: 'fake-session',
		});
		t.is(history?.turns[0].outcome, expected);
		t.is(history?.executions[0].outcome, expected);
		t.is(f.store.agentRuns.list(f.project.id, thread.id)[0]?.status, expected);
		t.is(
			(await f.service.getThreadSnapshot(request)).thread.runState,
			expected,
		);
	});
}

async function fixture(
	t: ExecutionContext,
	enableRuntime = false,
	onEvent?: (event: ProjectEvent) => void,
	withLifecycle = false,
	{
		connect = connectProject,
		...hooks
	}: Pick<
		Parameters<typeof createThreadService>[0],
		| 'onSessionPrepared'
		| 'onThreadSelected'
		| 'beforeFirstPrompt'
		| 'resolveLiveMode'
		| 'validateBeforePrepare'
		| 'resolveAttachments'
		| 'onUndoOffered'
		| 'undoClock'
	> & {connect?: typeof connectProject} = {},
) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-threads-')),
	);
	const store = await desktopStoreFactory.open({
		databasePath: path.join(root, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	const calls: string[] = [];
	const connections: NanocoderConnection[] = [];
	const clock = new FakeClock();
	let service!: ReturnType<typeof createThreadService>;
	const projectRoot = path.join(root, 'project');
	mkdirSync(projectRoot);
	let update: ConnectOptions['onSessionUpdate'];
	let titleUpdate: ConnectOptions['onTitleChanged'];
	let confirm: NonNullable<
		Parameters<typeof createThreadService>[0]['confirmDeleteHistory']
	> = async () => false;
	const supervisor = new ProjectSupervisor({
		clock: withLifecycle ? clock : undefined,
		activity: withLifecycle
			? (...args) => service.activity(...args)
			: undefined,
		recover: withLifecycle ? (...args) => service.restore(...args) : undefined,
		resolveRuntime: async () => {
			calls.push('launch');
			if (enableRuntime)
				return {
					ok: true,
					runtime: {
						...fakeRuntime,
						nodeVersion: process.version,
						version: '9.9.9',
						source: 'override',
					},
				};
			throw new Error('Metadata operations must not start Nanocoder');
		},
		clientInfo: {name: 'thread-fixture', version: '0.0.0'},
		confirmTrust: async () => false,
		connect: async options => {
			update = options.onSessionUpdate;
			titleUpdate = options.onTitleChanged;
			const connection = await connect(options);
			if (!('status' in connection)) connections.push(connection);
			return connection;
		},
	});
	const listeners = new Set<(event: ProjectEvent) => void>();
	const subscribe = supervisor.subscribe.bind(supervisor);
	supervisor.subscribe = listener => {
		listeners.add(listener);
		const off = subscribe(listener);
		return () => {
			listeners.delete(listener);
			off();
		};
	};
	t.teardown(async () => {
		await supervisor.close();
		service.dispose();
		store.close();
		rmSync(root, {recursive: true, force: true});
	});
	const project: ProjectInfo = {
		id: randomUUID(),
		canonicalRoot: projectRoot,
		sessionCwd: projectRoot,
		displayName: 'fixture',
		trusted: enableRuntime,
		defaultMode: 'auto-accept',
		lastOpenedAt: '2026-10-29T12:00:00.000Z',
		createdAt: '2026-10-29T12:00:00.000Z',
		availability: 'available',
		scope: 'project',
	};
	store.projects.save(project);
	service = createThreadService({
		...hooks,
		store,
		supervisor,
		clock,
		now: () => new Date('2026-10-30T14:00:00.000Z'),
		onEvent,
		confirmDeleteHistory: snapshot => {
			calls.push('confirm-delete');
			return confirm(snapshot);
		},
	});
	return {
		root,
		store,
		calls,
		connections,
		project,
		supervisor,
		service,
		clock,
		confirmDeletion: (callback: typeof confirm) => {
			confirm = callback;
		},
		notifyTitle: (sessionId: string, title: string) => {
			if (!titleUpdate) throw new Error('No fixture connection is ready');
			titleUpdate({sessionId, title});
		},
		notifyBatch: (sessionId: string, events: TurnEvent[]) => {
			for (const listener of listeners)
				listener({
					type: 'turn',
					projectId: project.id,
					threadId: sessionId,
					sequence: 1,
					events,
				});
		},
		notifyUpdate: (
			notification: Parameters<
				NonNullable<ConnectOptions['onSessionUpdate']>
			>[0],
		) => {
			if (!update) throw new Error('No fixture connection is ready');
			update(notification);
		},
		notify: (sessionId: string, text: string) => {
			if (!update) throw new Error('No fixture connection is ready');
			update({
				sessionId,
				update: {
					sessionUpdate: 'agent_message_chunk',
					content: {type: 'text', text},
				},
			});
		},
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

function nextFailure(supervisor: ProjectSupervisor) {
	const failed = deferred<void>();
	const off = supervisor.subscribe(event => {
		if (event.type === 'supervisor' && event.state.status === 'failed') {
			off();
			failed.resolve();
		}
	});
	return failed.promise;
}

function assertReplayMarkers(
	t: ExecutionContext,
	events: ProjectEvent[],
	thread: Pick<ThreadInfo, 'id' | 'projectId'>,
	markers: Array<['begin' | 'complete' | 'failed', number]>,
	expectedEpoch?: string,
) {
	const first = events[0];
	const epoch = first?.type === 'turn' ? first.replay?.epoch : undefined;
	if (markers.length) {
		t.regex(
			epoch ?? '',
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		if (expectedEpoch !== undefined) t.is(epoch, expectedEpoch);
	}
	t.deepEqual(
		events,
		markers.map(([phase, sequence]) => ({
			type: 'turn',
			projectId: thread.projectId,
			threadId: thread.id,
			sequence,
			events: [],
			replay: {epoch, phase},
		})),
	);
}

function seed(
	project: ProjectInfo,
	overrides: Partial<ThreadInfo> = {},
): ThreadInfo {
	return {
		id: randomUUID(),
		projectId: project.id,
		nanocoderSessionId: randomUUID(),
		title: 'fixture thread',
		archiveState: 'active',
		runState: 'ready',
		lastActivityAt: '2026-10-29T12:00:00.000Z',
		sessionCwd: project.sessionCwd,
		mode: 'normal',
		viewOnlyReason: null,
		...overrides,
	};
}

async function waitingThread(t: ExecutionContext, two = false) {
	const waiting = deferred<PermissionRequestInfo[]>();
	const requests: PermissionRequestInfo[] = [];
	const withdrawn: string[] = [];
	const context = await fixture(t, true, event => {
		if (event.type !== 'turn') return;
		for (const item of event.events) {
			if (item.type === 'permission-closed') withdrawn.push(item.id);
			if (item.type !== 'permission') continue;
			requests.push(item.request);
			if (requests.length === (two ? 2 : 1)) waiting.resolve(requests);
		}
	});
	if (two)
		writeFileSync(
			path.join(context.project.canonicalRoot, '.fake-nanocoder'),
			'two-tools',
		);
	const metadata: ThreadInfo[] = [];
	context.supervisor.subscribe(event => {
		if (event.type === 'thread') metadata.push(event.thread);
	});
	const thread = await context.service.createThread({
		projectId: context.project.id,
	});
	const target = {projectId: context.project.id, threadId: thread.id};
	const turn = context.service.promptThread({
		...target,
		text: 'fixture request',
	});
	void turn.catch(() => undefined);
	t.teardown(async () => {
		await context.supervisor
			.cancel(context.project.id, 'fake-session')
			.catch(() => undefined);
		await turn.catch(() => undefined);
	});
	return {
		...context,
		thread,
		target,
		turn,
		requests: await waiting.promise,
		withdrawn,
		connection: context.supervisor.getConnection(context.project.id),
		metadata,
	};
}

test('CHAT-17 independent ACP children stream, approve and finish out of order without crossing histories', async t => {
	const first = deferred<PermissionRequestInfo>();
	const second = deferred<PermissionRequestInfo>();
	const f = await fixture(
		t,
		true,
		event => {
			if (event.type !== 'turn') return;
			for (const item of event.events) {
				if (item.type === 'permission')
					(event.threadId === a.threadId ? first : second).resolve(
						item.request,
					);
			}
		},
		true,
		{
			connect: options =>
				connectProject({
					...options,
					env: {...process.env, NANOCODER_TEST_SCOPED_SESSIONS: '1'},
				}),
		},
	);
	const {project, supervisor, service} = f;
	const projectId = project.id;
	const scope = async () => ({
		projectId,
		threadId: (await service.createThread({projectId})).id,
	});
	await supervisor.ensureProcess(project);
	const original = supervisor.getConnection(projectId);
	const a = await scope();
	const turnA = service.promptThread({...a, text: 'first chat'});
	const approvalA = await first.promise;
	const before = await service.getThreadSnapshot(a);
	t.true(before.events.some(event => event.type === 'text'));
	await t.throwsAsync(service.promptThread({...a, text: 'duplicate'}), {
		code: 'BUSY',
	});
	const b = await scope();
	const turnB = service.promptThread({...b, text: 'second chat'});
	const approvalB = await Promise.race([
		second.promise,
		turnB.then(() => {
			throw new Error('Second turn finished without its own approval');
		}),
	]);
	t.is(f.connections.length, 2);
	t.is(supervisor.getConnection(projectId, a.threadId), original);
	t.not(supervisor.getConnection(projectId, b.threadId), original);
	await t.throwsAsync(
		service.answerThreadPermission({
			...a,
			requestId: approvalB.id,
			optionId: 'allow',
		}),
		{code: 'DENIED'},
	);
	const sessionA = before.thread.nanocoderSessionId;
	if (!sessionA) return t.fail('Expected a session in the first chat');
	f.notify(sessionA, 'wrong process');
	f.notifyTitle(sessionA, 'wrong title');
	await service.answerThreadPermission({
		...b,
		requestId: approvalB.id,
		optionId: 'allow',
	});
	t.deepEqual(await turnB, {stopReason: 'end_turn'});
	t.deepEqual(await service.openThread(a), before);
	t.true(service.activity(projectId).runningTurn);
	t.is((await service.getThreadSnapshot(b)).thread.runState, 'ready');
	await supervisor.stop(projectId, b.threadId);
	const replayed = await service.openThread(b);
	t.false(replayed.replaying);
	t.deepEqual(
		replayed.events.map(event => event.type),
		['user', 'text', 'tool'],
	);
	t.deepEqual(await service.getThreadSnapshot(a), before);
	t.is(supervisor.getConnection(projectId, a.threadId), original);
	t.is(f.connections.length, 3);
	t.true(service.isProjectBusy(projectId, ''));
	await t.throwsAsync(service.archiveThread({...b, archived: true}), {
		code: 'BUSY',
	});
	await service.cancelThread(a);
	t.deepEqual(await turnA, {stopReason: 'cancelled'});
	await t.throwsAsync(
		service.answerThreadPermission({
			...a,
			requestId: approvalA.id,
			optionId: 'allow',
		}),
		{code: 'DENIED'},
	);
	t.is((await service.getThreadSnapshot(b)).thread.runState, 'ready');
	t.false(service.activity(projectId).runningTurn);
});

test('CHAT-17 a late rejection after a child exits records only its own failure and detach cancels its pending retry', async t => {
	const {service, project, supervisor, clock, connections} = await fixture(
		t,
		true,
		undefined,
		true,
	);
	const projectId = project.id;
	const scope = {
		projectId,
		threadId: (await service.createThread({projectId})).id,
	};
	await supervisor.ensureProcess(project, scope.threadId);
	const idle = supervisor.getConnection(projectId, scope.threadId);
	const peer = await service.createThread({projectId, sideChat: true});
	const second = {projectId, threadId: peer.id};
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'die-in-turn',
	);
	await supervisor.ensureProcess(project, peer.id);
	const dying = supervisor.getConnection(projectId, peer.id);
	const failedPid = fakeEvents(dying.stderr.lines()).find(
		event => event.started,
	)?.pid;
	const prompt = dying.prompt.bind(dying);
	dying.prompt = async (...args) => {
		try {
			return await prompt(...args);
		} finally {
			await dying.exited;
		}
	};
	await t.throwsAsync(service.promptThread({...second, text: 'fail'}));
	t.is((await service.getThreadSnapshot(second)).thread.runState, 'failed');
	t.is(supervisor.getConnection(projectId, scope.threadId), idle);
	t.truthy(failedPid);
	t.true(
		fakeEvents(supervisor.getDiagnostics(projectId).lines).some(
			event => event.pid === failedPid,
		),
	);
	t.not(supervisor.getState(projectId, peer.id).restart.nextAttemptAt, null);
	await service.detach([project]);
	t.is(supervisor.getState(projectId, peer.id).restart.nextAttemptAt, null);
	clock.advance(1000);
	t.is(connections.length, 2);
});

test('CHAT-17 a child exit does not cancel a sibling still reading its attachments', async t => {
	const entered = deferred<void>();
	const finish = deferred<void>();
	t.teardown(() => finish.resolve());
	const {project, service, supervisor} = await fixture(
		t,
		true,
		undefined,
		true,
		{
			resolveAttachments: async () => {
				entered.resolve();
				await finish.promise;
				return {blocks: [], summary: []};
			},
		},
	);
	const projectId = project.id;
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'echo-text',
	);
	const main = await service.createThread({projectId});
	await supervisor.ensureProcess(project, main.id);
	const first = supervisor.getConnection(projectId, main.id);
	const side = await service.createThread({projectId, sideChat: true});
	const unsubscribe = supervisor.subscribe(event => {
		if (projectUnavailable(event))
			service.projectOperations.invalidate(event.projectId);
	});
	t.teardown(unsubscribe);
	const turn = service.promptThread({
		projectId,
		threadId: side.id,
		text: 'still preparing',
		attachments: [{kind: 'file', path: 'a.txt'}],
	});
	await entered.promise;
	const failed = nextFailure(supervisor);
	await first.close();
	await failed;
	finish.resolve();
	t.is((await turn).stopReason, 'end_turn');
});

test('CHAT-17 cancellation waits for the same child to finish launching without sending', async t => {
	const entered = deferred<void>();
	const release = deferred<void>();
	t.teardown(() => release.resolve());
	let launches = 0;
	const {project, supervisor, service} = await fixture(
		t,
		true,
		undefined,
		true,
		{
			connect: async options => {
				if (++launches === 2) {
					entered.resolve();
					await release.promise;
				}
				return connectProject(options);
			},
		},
	);
	const projectId = project.id;
	const main = await service.createThread({projectId});
	await supervisor.ensureProcess(project, main.id);
	const first = supervisor.getConnection(projectId, main.id);
	const side = await service.createThread({projectId, sideChat: true});
	const target = {projectId, threadId: side.id};
	const turn = service.promptThread({...target, text: 'never sent'});
	await entered.promise;
	const cancellation = service.cancelThread(target);
	release.resolve();
	t.is(await cancellation, null);
	t.deepEqual(await turn, {stopReason: 'cancelled', preDispatch: true});
	t.deepEqual((await service.getThreadSnapshot(target)).events, []);
	t.is(supervisor.getConnection(projectId, main.id), first);
});

test('CHAT-17 cancelling during attachment resolution cannot launch a delayed turn', async t => {
	const entered = deferred<void>();
	const finish = deferred<void>();
	const {project, service, calls} = await fixture(t, true, undefined, true, {
		resolveAttachments: async () => {
			entered.resolve();
			await finish.promise;
			return {blocks: [], summary: []};
		},
	});
	const projectId = project.id;
	const thread = await service.createThread({projectId});
	const target = {projectId, threadId: thread.id};
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'echo-text',
	);
	const turn = service.promptThread({
		...target,
		text: 'cancel',
		attachments: [{kind: 'file', path: 'a.txt'}],
	});
	await entered.promise;
	const cancellation = service.cancelThread(target);
	finish.resolve();
	await cancellation;
	t.deepEqual(await turn, {stopReason: 'cancelled', preDispatch: true});
	t.deepEqual(calls, []);
});

test('Nanocoder dying during a recovery resume is retried as a process without resuming that thread again (ACP-13, CHAT-09)', async t => {
	const {project, service, store, supervisor, clock, connections} =
		await fixture(t, true, undefined, true);
	const thread = await service.createThread({projectId: project.id});
	const marker = path.join(project.canonicalRoot, '.fake-nanocoder');
	const crashed = nextFailure(supervisor);
	writeFileSync(marker, 'die-in-turn');
	await t.throwsAsync(
		service.promptThread({
			projectId: project.id,
			threadId: thread.id,
			text: 'synthetic failure',
		}),
	);
	await crashed;
	writeFileSync(marker, 'die-on-resume');
	const died = nextFailure(supervisor);
	clock.advance(1000);
	await died;
	t.is(store.threads.get(project.id, thread.id)?.runState, 'failed');
	t.not(supervisor.getState(project.id).restart.nextAttemptAt, null);
	const ready = deferred<void>();
	const off = supervisor.subscribe(event => {
		if (event.type === 'supervisor' && event.state.status === 'ready')
			ready.resolve();
	});
	clock.advance(60_000);
	await ready.promise;
	off();
	const retried = connections.at(-1);
	if (!retried) throw new Error('Missing retried connection');
	t.is(supervisor.getConnection(project.id), retried);
	t.false(
		fakeEvents(retried.stderr.lines()).some(
			event => event.method === 'session/resume',
		),
	);
});

test('thread cancellation waits for the exact owning supervisor settlement before replying (ACP-10)', async t => {
	const {service, supervisor, target, turn} = await waitingThread(t);
	const original = supervisor.cancel.bind(supervisor);
	const entered = deferred<void>();
	const release = deferred<void>();
	t.teardown(() => {
		release.resolve();
		supervisor.cancel = original;
	});
	supervisor.cancel = async (...args) => {
		await original(...args);
		entered.resolve();
		await release.promise;
	};
	let settled = false;
	const cancellation = service.cancelThread(target).then(result => {
		settled = true;
		return result;
	});
	await entered.promise;
	t.false(settled);
	release.resolve();
	t.is(await cancellation, null);
	t.deepEqual(await turn, {stopReason: 'cancelled'});
});

test('CHAT-17 a sibling trust refusal withdraws a pending approval from the retained transcript', async t => {
	const {project, service, supervisor, target, requests, withdrawn, turn} =
		await waitingThread(t);
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'untrusted',
	);
	const sibling = await service.createThread({projectId: project.id});
	t.is(
		(await supervisor.ensureProcess(project, sibling.id)).status,
		'untrusted',
	);
	await turn.catch(() => undefined);
	const {events} = await service.getThreadSnapshot(target);
	t.deepEqual(withdrawn, [requests[0].id]);
	t.false(events.some(event => event.type === 'permission'));
	await t.throwsAsync(
		service.answerThreadPermission({
			...target,
			requestId: requests[0].id,
			optionId: 'allow',
		}),
	);
});

test('signal exit settles the thread activity and revokes its pending approval (ACP-13, ACP-10)', async t => {
	const {project, service, supervisor, connection, target, requests, turn} =
		await waitingThread(t);
	t.true(service.activity(project.id).runningTurn);
	const started = fakeEvents(connection.stderr.lines()).find(
		event => event.started,
	);
	if (typeof started?.pid !== 'number') throw new Error('Missing fake child');
	const failed = deferred<void>();
	const off = supervisor.subscribe(event => {
		if (event.type === 'supervisor' && event.state.status === 'failed')
			failed.resolve();
	});
	const rejected = t.throwsAsync(turn);
	process.kill(started.pid, 'SIGTERM');
	await failed.promise;
	await rejected;
	off();
	t.deepEqual(
		supervisor.getState(project.id).exit,
		process.platform === 'win32'
			? {code: 1, signal: null}
			: {code: null, signal: 'SIGTERM'},
	);
	t.false(service.activity(project.id).runningTurn);
	await t.throwsAsync(
		service.answerThreadPermission({
			...target,
			requestId: requests[0].id,
			optionId: 'allow',
		}),
	);
});

test('ACP-10 renderer detach drops cancelled approval payloads from retained snapshots before reopen', async t => {
	const {
		project,
		service,
		store,
		supervisor,
		connection,
		target,
		requests,
		turn,
	} = await waitingThread(t, true);
	const before = await service.getThreadSnapshot(target);
	t.is(before.events.filter(event => event.type === 'permission').length, 2);
	const scope = {...target, sessionId: 'fake-session'};
	const history = store.threadHistory.read(scope);
	await service.detach([project]);
	await turn;
	t.is(supervisor.getState(project.id).status, 'stopped');
	t.deepEqual(
		fakeEvents(connection.stderr.lines()).filter(event => event.answer),
		[{answer: {outcome: 'cancelled'}}],
	);
	const after = await service.getThreadSnapshot(target);
	t.deepEqual(
		after.events,
		before.events.filter(
			event =>
				event.type !== 'permission' && event.type !== 'permission-closed',
		),
	);
	t.is(after.sequence, before.sequence);
	t.is(after.result, undefined);
	t.deepEqual(store.threadHistory.read(scope), history);
	for (const request of requests)
		await t.throwsAsync(
			service.answerThreadPermission({
				...target,
				requestId: request.id,
				optionId: 'allow',
			}),
			{instanceOf: IpcFailure, code: 'DENIED'},
		);
	const reopened = await service.openThread(target);
	t.is(reopened.thread.nanocoderSessionId, 'fake-session');
	t.false(
		reopened.events.some(
			event =>
				event.type === 'permission' || event.type === 'permission-closed',
		),
	);
});

test('a restarted waiting thread is interrupted with no synthetic terminal, launch or surviving approval authority (CHAT-03, ACP-10)', async t => {
	const {project, root, service, store, supervisor, target, requests, turn} =
		await waitingThread(t);
	const waiting = store.threads.get(project.id, target.threadId);
	if (!waiting) throw new Error('Missing waiting fixture thread');
	t.is(waiting.runState, 'waiting-approval');
	await service.detach([project]);
	await turn;
	service.dispose();
	store.threads.save(waiting);
	store.close();
	const reopened = await desktopStoreFactory.open({
		databasePath: path.join(root, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	let launches = 0;
	const fresh = new ProjectSupervisor({
		resolveRuntime: async () => {
			launches++;
			throw new Error('Restart metadata must not launch');
		},
		clientInfo: {name: 'restart-fixture', version: '0.0.0'},
		confirmTrust: async () => false,
	});
	const mapped: ProjectEvent[] = [];
	const restarted = createThreadService({
		store: reopened,
		supervisor: fresh,
		onEvent: event => mapped.push(event),
	});
	t.teardown(async () => {
		restarted.dispose();
		await fresh.close();
		reopened.close();
	});
	t.is(
		reopened.threads.get(project.id, target.threadId)?.runState,
		'interrupted',
	);
	t.deepEqual(await restarted.getThreadSnapshot(target), {
		thread: {...waiting, runState: 'interrupted'},
		sequence: 0,
		events: [],
		replaying: false,
		historyUnloaded: true,
	});
	await t.throwsAsync(
		restarted.answerThreadPermission({
			...target,
			requestId: requests[0].id,
			optionId: 'allow',
		}),
		{instanceOf: IpcFailure, code: 'DENIED'},
	);
	t.false(
		fresh.answerPermission(
			project.id,
			waiting.nanocoderSessionId ?? '',
			requests[0].id,
			'allow',
		),
	);
	t.is(fresh.getState(project.id).activeThreadId, null);
	t.is(launches, 0);
	t.deepEqual(mapped, []);
	t.false(
		supervisor.answerPermission(
			project.id,
			waiting.nanocoderSessionId ?? '',
			requests[0].id,
			'allow',
		),
	);
});

test('thread detach cancels running and starting projects while preserving idle processes (ACP-13, ACP-10)', async t => {
	const {root, service, supervisor, store, project, turn, connection} =
		await waitingThread(t);
	const peers = ['idle', 'starting'].map(name => {
		const folder = path.join(root, name);
		mkdirSync(folder);
		const chosen = {
			...project,
			id: randomUUID(),
			canonicalRoot: folder,
			sessionCwd: folder,
		};
		store.projects.save(chosen);
		return chosen;
	});
	await supervisor.ensureProcess(peers[0]);
	const starting = supervisor.ensureProcess(peers[1]);
	await service.detach([project, ...peers]);
	t.is(supervisor.getState(project.id).status, 'stopped');
	t.is(supervisor.getState(peers[0].id).status, 'ready');
	await starting;
	t.is(supervisor.getState(peers[1].id).status, 'stopped');
	t.deepEqual(await turn, {stopReason: 'cancelled'});
	t.is(service.activity(project.id).openSessions, 0);
	await connection.exited;
	t.deepEqual(
		fakeEvents(connection.stderr.lines())
			.filter(event => 'answer' in event)
			.map(event => event.answer),
		[{outcome: 'cancelled'}],
	);
});

for (const action of ['cancel', 'detach'] as const) {
	for (const resume of [false, true]) {
		test(`a late ${resume ? 'resumed' : 'new'} mode result after ${action} cannot commit session preparation or user content (ACP-10, ACP-13)`, async t => {
			const {service, store, supervisor, project} = await fixture(t, true);
			const thread = resume
				? seed(project, {nanocoderSessionId: 'fake-session'})
				: await service.createThread({projectId: project.id});
			if (resume) store.threads.save(thread);
			await supervisor.ensureProcess(project);
			const connection = supervisor.getConnection(project.id);
			const entered = deferred<void>();
			const release = deferred<void>();
			t.teardown(() => release.resolve());
			if (resume) {
				const original = connection.resumeSession;
				connection.resumeSession = async (...args) => {
					const value = await original(...args);
					entered.resolve();
					await release.promise;
					return value;
				};
			} else {
				const original = connection.newSession;
				connection.newSession = async (...args) => {
					const value = await original(...args);
					entered.resolve();
					await release.promise;
					return value;
				};
			}
			const request = {projectId: project.id, threadId: thread.id};
			const turn = service.promptThread({...request, text: 'never published'});
			void turn.catch(() => undefined);
			const rejected =
				action === 'detach'
					? t.throwsAsync(turn, {code: 'AGENT_UNAVAILABLE'})
					: undefined;
			await entered.promise;
			const stopped =
				action === 'detach'
					? service.detach([])
					: service.cancelThread(request);
			release.resolve();
			await stopped;
			if (rejected) await rejected;
			else
				t.deepEqual(await turn, {stopReason: 'cancelled', preDispatch: true});
			const snapshot = await service.getThreadSnapshot(request);
			t.is(snapshot.thread.nanocoderSessionId, resume ? 'fake-session' : null);
			// A cancel lets the resume in flight finish, so its saved history is shown.
			t.deepEqual(
				snapshot.events.map(event => event.type),
				action === 'cancel' && resume ? ['user', 'text', 'tool'] : [],
			);
			t.false(
				snapshot.events.some(
					event => event.type === 'user' && event.text === 'never published',
				),
			);
			t.false(
				fakeEvents(connection.stderr.lines()).some(
					event => event.method === 'session/prompt',
				),
			);
		});
	}
}

// Joined here so that no scanner reads the fixture as a real token.
const fakeToken = ['ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('');
const dirtyTitle = `\u202efdp.exe\u200e ${fakeToken}\u0007 done`;

test('a title Nanocoder sends is redacted and cleaned too, and one with nothing left is ignored (DATA-04)', async t => {
	const {project, service, store, supervisor, notifyTitle} = await fixture(
		t,
		true,
	);
	const thread = await service.createThread({projectId: project.id});
	await supervisor.ensureProcess(project);
	supervisor.getConnection(project.id).prompt = async () => ({
		stopReason: 'end_turn',
	});
	await service.promptThread({
		projectId: project.id,
		threadId: thread.id,
		text: 'first synthetic task',
	});
	const sessionId = store.threads.get(
		project.id,
		thread.id,
	)?.nanocoderSessionId;
	if (!sessionId) throw new Error('Missing saved session');
	notifyTitle(sessionId, dirtyTitle);
	t.is(
		store.threads.get(project.id, thread.id)?.title,
		'fdp.exe [redacted] done',
	);
	notifyTitle(sessionId, '\u202e\u200e');
	t.is(
		store.threads.get(project.id, thread.id)?.title,
		'fdp.exe [redacted] done',
	);
});

test('an imported session title is redacted and cleaned, and one with nothing left becomes the default (DATA-04)', async t => {
	for (const [title, expected] of [
		[dirtyTitle, 'fdp.exe [redacted] done'],
		['\u202e\u200e', 'new thread'],
	]) {
		const f = await importableFixture(t, 'dirty-session');
		f.connection.listSessions = async () => ({
			sessions: [
				{...discoveryRow(f.project.canonicalRoot, 'dirty-session'), title},
			],
		});
		await f.service.discoverSessions({projectId: f.project.id});
		const imported = await f.service.importSession({
			projectId: f.project.id,
			sessionId: 'dirty-session',
		});
		t.is(imported.title, expected);
	}
});

test('the automatic title is redacted, free of control and bidi characters, and cut on a character boundary (DATA-04)', async t => {
	const [rlo, lri, pdi, bell, emoji, zwsp] = [
		0x202e, 0x2066, 0x2069, 7, 0x1f600, 0x200b,
	].map(code => String.fromCodePoint(code));
	const [front, back] = [fakeToken.slice(0, 12), fakeToken.slice(12)];
	const cases: Array<[string, string]> = [
		// A hidden character inside a secret must not stop it from being redacted.
		[`${front}${zwsp}${back}`, '[redacted]'],
		[`token ${front}${rlo}${back} sent`, 'token [redacted] sent'],
		[
			`export GITHUB_TOKEN=${fakeToken} && deploy`,
			'export GITHUB_TOKEN=[redacted] && deploy',
		],
		['a\u200eb\u200fc\u061cd\u200be', 'abcde'],
		[
			'curl -H "Authorization: Bearer sk-ant-api03-ZZZZZZZZZZZZZZZZ"',
			'curl -H "Authorization: [redacted]"',
		],
		[
			`${rlo}fdp.exe${lri} is${pdi} the${bell} file\n\tnow`,
			'fdp.exe is the file now',
		],
		['a'.repeat(79) + emoji + emoji, 'a'.repeat(79) + emoji],
		[`${rlo}${bell}`, 'new thread'],
	];
	for (const [text, title] of cases) {
		const {project, service, supervisor} = await fixture(t, true);
		await supervisor.ensureProcess(project);
		supervisor.getConnection(project.id).prompt = async () => ({
			stopReason: 'end_turn',
		});
		const {id} = await service.createThread({projectId: project.id});
		await service.promptThread({projectId: project.id, threadId: id, text});
		const snapshot = await service.getThreadSnapshot({
			projectId: project.id,
			threadId: id,
		});
		t.is(snapshot.thread.title, title);
		await supervisor.close();
	}
});

test('remove keeps upstream history and cleans only the removed desktop selection (CHAT-14, DATA-07)', async t => {
	const {project, service, store, calls} = await fixture(t);
	const thread = seed(project);
	const kept = seed(project);
	store.threads.save(thread);
	store.threads.save(kept);
	store.updateUiState({
		activeProjectId: project.id,
		activeThreadId: thread.id,
		openThreadIds: [thread.id, kept.id],
	});
	t.is(
		await service.removeThread({projectId: project.id, threadId: thread.id}),
		null,
	);
	t.is(store.threads.get(project.id, thread.id), undefined);
	t.deepEqual(store.threads.get(project.id, kept.id), kept);
	t.is(store.getUiState().activeProjectId, project.id);
	t.is(store.getUiState().activeThreadId, null);
	t.deepEqual(store.getUiState().openThreadIds, [kept.id]);
	t.deepEqual(calls, []);
});

test('#66 archive undo restores and selects the original thread without launching Nanocoder', async t => {
	const offers: ThreadUndoOffer[] = [];
	const {project, service, store, calls} = await fixture(
		t,
		false,
		undefined,
		false,
		{
			onUndoOffered: offer => offers.push(offer),
		},
	);
	const thread = seed(project, {nanocoderSessionId: 'archive-undo-session'});
	store.threads.save(thread);
	store.updateUiState({activeProjectId: project.id});
	await service.archiveThread({
		projectId: project.id,
		threadId: thread.id,
		archived: true,
	});
	t.is(offers[0]?.kind, 'archive');
	t.deepEqual(await service.undoThreadChange(offers[0]), {
		thread,
		selected: true,
	});
	t.is(store.getUiState().activeThreadId, thread.id);
	t.deepEqual(calls, []);
});

test('cross-project thread mutations refuse before any side effect (CHAT-14)', async t => {
	const {root, project, service, store, calls} = await fixture(t);
	const otherRoot = path.join(root, 'other');
	mkdirSync(otherRoot);
	const other = {
		...project,
		id: randomUUID(),
		canonicalRoot: otherRoot,
		sessionCwd: otherRoot,
	};
	store.projects.save(other);
	const thread = seed(other);
	store.threads.save(thread);
	const request = {projectId: project.id, threadId: thread.id};
	for (const work of [
		() => service.archiveThread({...request, archived: true}),
		() => service.removeThread(request),
	]) {
		const error = await t.throwsAsync(work(), {instanceOf: IpcFailure});
		t.is((error as IpcFailure).code, 'NOT_FOUND');
	}
	t.deepEqual(store.threads.get(other.id, thread.id), thread);
	t.deepEqual(calls, []);
});

test('first prompt refuses an untrusted project without starting Nanocoder (CHAT-04, SEC-17)', async t => {
	const {project, service, store, calls} = await fixture(t);
	const thread = await service.createThread({projectId: project.id});
	const error = await t.throwsAsync(
		service.promptThread({
			projectId: project.id,
			threadId: thread.id,
			text: 'fixture prompt',
		}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'DENIED');
	t.is(store.threads.get(project.id, thread.id)?.nanocoderSessionId, null);
	t.deepEqual(calls, []);
});

test('first prompt refuses a moved project root before execution (CHAT-04, SEC-17)', async t => {
	const {project, service, store, calls} = await fixture(t, true);
	const thread = await service.createThread({projectId: project.id});
	renameSync(project.canonicalRoot, `${project.canonicalRoot}-moved`);
	const error = await t.throwsAsync(
		service.promptThread({
			projectId: project.id,
			threadId: thread.id,
			text: 'fixture prompt',
		}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'DENIED');
	t.is(store.threads.get(project.id, thread.id)?.nanocoderSessionId, null);
	t.deepEqual(calls, []);
});

test('failed mode preparation stores no session and publishes no content (CHAT-04, DEC-31)', async t => {
	const events: ProjectEvent[] = [];
	const {project, service, store} = await fixture(t, true, event => {
		if (event.type === 'turn') events.push(event);
	});
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'mode-fails',
	);
	const thread = await service.createThread({projectId: project.id});
	const error = await t.throwsAsync(
		service.promptThread({
			projectId: project.id,
			threadId: thread.id,
			text: 'fixture prompt',
		}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'AGENT_UNAVAILABLE');
	t.is(store.threads.get(project.id, thread.id)?.nanocoderSessionId, null);
	t.deepEqual(events, []);
});

test('trust revoked during session preparation prevents content and execution (CHAT-04, SEC-17)', async t => {
	const events: ProjectEvent[] = [];
	const {project, service, store, supervisor} = await fixture(
		t,
		true,
		event => {
			if (event.type === 'turn') events.push(event);
		},
	);
	const thread = await service.createThread({projectId: project.id});
	await supervisor.ensureProcess(project);
	const connection = supervisor.getConnection(project.id);
	const original = connection.newSession;
	connection.newSession = async mode => {
		const session = await original(mode);
		store.projects.save({...project, trusted: false});
		return session;
	};
	let prompts = 0;
	connection.prompt = async () => {
		prompts++;
		return {stopReason: 'end_turn'};
	};
	const error = await t.throwsAsync(
		service.promptThread({
			projectId: project.id,
			threadId: thread.id,
			text: 'fixture prompt',
		}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'DENIED');
	t.is(
		store.threads.get(project.id, thread.id)?.nanocoderSessionId,
		'fake-session',
	);
	t.is(prompts, 0);
	t.deepEqual(events, []);
});

test('accepted history deletion uses the saved session and removes metadata only after success (CHAT-14, DATA-07)', async t => {
	const {project, service, store, supervisor, confirmDeletion} = await fixture(
		t,
		true,
	);
	const thread = seed(project);
	store.threads.save(thread);
	store.updateUiState({
		activeProjectId: project.id,
		activeThreadId: thread.id,
		openThreadIds: [thread.id],
	});
	confirmDeletion(async () => true);
	await supervisor.ensureProcess(project);
	const deleted: string[] = [];
	supervisor.getConnection(project.id).deleteSession = async sessionId => {
		t.deepEqual(store.threads.get(project.id, thread.id), thread);
		deleted.push(sessionId);
	};
	t.deepEqual(
		await service.deleteThreadHistory({
			projectId: project.id,
			threadId: thread.id,
		}),
		{status: 'deleted'},
	);
	t.deepEqual(deleted, [thread.nanocoderSessionId]);
	t.is(store.threads.get(project.id, thread.id), undefined);
	t.is(store.getUiState().activeThreadId, null);
	t.deepEqual(store.getUiState().openThreadIds, []);
});

test('an upstream history deletion failure preserves the desktop row (CHAT-14)', async t => {
	const {project, service, store, supervisor, confirmDeletion} = await fixture(
		t,
		true,
	);
	const thread = seed(project);
	store.threads.save(thread);
	confirmDeletion(async () => true);
	await supervisor.ensureProcess(project);
	supervisor.getConnection(project.id).deleteSession = async () => {
		throw new NanocoderFailure('AGENT_UNAVAILABLE', 'Fixture delete failed');
	};
	const error = await t.throwsAsync(
		service.deleteThreadHistory({projectId: project.id, threadId: thread.id}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'AGENT_UNAVAILABLE');
	t.deepEqual(store.threads.get(project.id, thread.id), thread);
});

test('a history confirmation cannot delete a changed session identity (CHAT-14)', async t => {
	const {project, service, store, calls, confirmDeletion} = await fixture(
		t,
		true,
	);
	const thread = seed(project);
	store.threads.save(thread);
	const changed = {...thread, nanocoderSessionId: 'different-fixture-session'};
	confirmDeletion(async () => {
		store.threads.save(changed);
		return true;
	});
	const error = await t.throwsAsync(
		service.deleteThreadHistory({projectId: project.id, threadId: thread.id}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'DENIED');
	t.deepEqual(store.threads.get(project.id, thread.id), changed);
	t.deepEqual(calls, ['confirm-delete']);
});

test('opening a stored session delegates replay and never restores yolo (CHAT-04, DEC-31)', async t => {
	const events: ProjectEvent[] = [];
	const {project, service, store, supervisor} = await fixture(
		t,
		true,
		event => {
			if (event.type === 'turn') events.push(event);
		},
	);
	const thread = seed(project, {
		nanocoderSessionId: 'fake-session',
		mode: 'yolo',
	});
	store.threads.save(thread);
	const snapshot = await service.openThread({
		projectId: project.id,
		threadId: thread.id,
	});
	t.is(snapshot.thread.nanocoderSessionId, 'fake-session');
	t.is(snapshot.thread.runState, 'ready');
	t.is(snapshot.thread.mode, 'auto-accept');
	t.deepEqual(snapshot.events, [
		{type: 'user', text: 'Earlier question', excludeFromHistory: true},
		{type: 'text', text: 'Earlier answer'},
		{
			type: 'tool',
			id: 'old_call',
			title: 'execute_bash: echo old',
			status: 'unknown',
			history: {outcome: 'unknown'},
		},
	]);
	assertReplayMarkers(
		t,
		events,
		thread,
		[
			['begin', 1],
			['complete', 3],
		],
		snapshot.replayEpoch,
	);
	const connection = supervisor.getConnection(project.id);
	await supervisor.close();
	const modes = fakeEvents(connection.stderr.lines())
		.filter(event => event.method === 'session/set_mode')
		.map(event => (event.params as {modeId: string}).modeId);
	t.deepEqual(modes, ['auto-accept']);
});

test('renaming a desktop-only thread stores manual metadata without starting Nanocoder (CHAT-12)', async t => {
	const {project, service, store, calls} = await fixture(t);
	const thread = await service.createThread({projectId: project.id});
	const renamed = await service.renameThread({
		projectId: project.id,
		threadId: thread.id,
		title: '  fixture manual title  ',
	});
	t.deepEqual(renamed, {...thread, title: 'fixture manual title'});
	t.deepEqual(store.threads.get(project.id, thread.id), renamed);
	t.true(store.threads.getTitleManuallySet(project.id, thread.id));
	t.deepEqual(calls, []);
});

test('a rejected upstream rename preserves the local title and automatic flag (CHAT-12)', async t => {
	const {project, service, store, supervisor} = await fixture(t, true);
	const thread = seed(project);
	store.threads.save(thread);
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'extensions',
	);
	await supervisor.ensureProcess(project);
	supervisor.getConnection(project.id).renameSession = async () => {
		throw new NanocoderFailure('AGENT_UNAVAILABLE', 'fixture rename failed');
	};
	await t.throwsAsync(
		service.renameThread({
			projectId: project.id,
			threadId: thread.id,
			title: 'fixture manual title',
		}),
		{code: 'AGENT_UNAVAILABLE'},
	);
	t.deepEqual(store.threads.get(project.id, thread.id), thread);
	t.false(store.threads.getTitleManuallySet(project.id, thread.id));
});

test('thread approval answers refuse unknown unoffered wrong-thread and closed requests (ACP-10, CHAT-06)', async t => {
	const {
		project,
		store,
		service,
		supervisor,
		connection,
		target,
		turn,
		requests,
	} = await waitingThread(t);
	const other = seed(project);
	store.threads.save(other);
	const answer = {...target, requestId: requests[0].id, optionId: 'allow'};
	for (const [request, code] of [
		[{...answer, threadId: randomUUID()}, 'NOT_FOUND'],
		[{...answer, projectId: randomUUID()}, 'NOT_FOUND'],
		[{...answer, threadId: other.id}, 'DENIED'],
		[{...answer, requestId: 'unknown-request'}, 'DENIED'],
		[{...answer, optionId: 'not-offered'}, 'DENIED'],
	] as const)
		await t.throwsAsync(service.answerThreadPermission(request), {
			instanceOf: IpcFailure,
			code,
		});
	t.is(
		store.threads.get(project.id, target.threadId)?.runState,
		'waiting-approval',
	);
	t.is(await service.answerThreadPermission(answer), null);
	t.deepEqual(await turn, {stopReason: 'end_turn'});
	await t.throwsAsync(service.answerThreadPermission(answer), {
		instanceOf: IpcFailure,
		code: 'DENIED',
	});
	await supervisor.close();
	t.deepEqual(
		fakeEvents(connection.stderr.lines())
			.filter(event => 'answer' in event)
			.map(event => event.answer),
		[{outcome: 'selected', optionId: 'allow'}],
	);
});

test('thread cancellation scopes the active session and cancels every approval without allowing it (ACP-10, CHAT-06)', async t => {
	const {
		project,
		store,
		service,
		supervisor,
		connection,
		target,
		turn,
		requests,
	} = await waitingThread(t, true);
	const other = seed(project);
	store.threads.save(other);
	t.is(await service.cancelThread({...target, threadId: other.id}), null);
	t.is(supervisor.getState(project.id).activeThreadId, 'fake-session');
	t.is(await service.cancelThread(target), null);
	t.deepEqual(await turn, {stopReason: 'cancelled'});
	t.is(store.threads.get(project.id, target.threadId)?.runState, 'interrupted');
	for (const request of requests)
		await t.throwsAsync(
			service.answerThreadPermission({
				...target,
				requestId: request.id,
				optionId: 'allow',
			}),
			{instanceOf: IpcFailure, code: 'DENIED'},
		);
	await supervisor.close();
	t.deepEqual(
		fakeEvents(connection.stderr.lines())
			.filter(event => 'answer' in event)
			.map(event => event.answer),
		[{outcome: 'cancelled'}],
	);
});

test('cancelling a sessionless thread is local and unknown targets are refused (ACP-10)', async t => {
	const {project, service, calls} = await fixture(t);
	const thread = await service.createThread({projectId: project.id});
	const target = {projectId: project.id, threadId: thread.id};
	t.is(await service.cancelThread(target), null);
	await t.throwsAsync(
		service.cancelThread({...target, threadId: randomUUID()}),
		{instanceOf: IpcFailure, code: 'NOT_FOUND'},
	);
	t.deepEqual(calls, []);
});

test('revoked trust refuses a live approval but still permits cancelling the turn (ACP-10, SEC-17)', async t => {
	const {
		project,
		store,
		service,
		supervisor,
		connection,
		target,
		turn,
		requests,
	} = await waitingThread(t);
	store.projects.save({...project, trusted: false});
	await t.throwsAsync(
		service.answerThreadPermission({
			...target,
			requestId: requests[0].id,
			optionId: 'allow',
		}),
		{instanceOf: IpcFailure, code: 'DENIED'},
	);
	t.is(await service.cancelThread(target), null);
	t.deepEqual(await turn, {stopReason: 'cancelled'});
	await supervisor.close();
	t.deepEqual(
		fakeEvents(connection.stderr.lines())
			.filter(event => 'answer' in event)
			.map(event => event.answer),
		[{outcome: 'cancelled'}],
	);
});

for (const mode of ['prompt-error', 'die-in-turn']) {
	test(`${mode} publishes failed instead of leaving the thread running (CHAT-15, DEC-33)`, async t => {
		const {project, store, service, supervisor} = await fixture(t, true);
		writeFileSync(path.join(project.canonicalRoot, '.fake-nanocoder'), mode);
		const metadata: ThreadInfo[] = [];
		supervisor.subscribe(event => {
			if (event.type === 'thread') metadata.push(event.thread);
		});
		const thread = await service.createThread({projectId: project.id});
		await t.throwsAsync(
			service.promptThread({
				projectId: project.id,
				threadId: thread.id,
				text: 'fixture prompt',
			}),
			{instanceOf: IpcFailure, code: 'AGENT_UNAVAILABLE'},
		);
		const stored = store.threads.get(project.id, thread.id);
		t.is(stored?.runState, 'failed');
		t.is(stored?.nanocoderSessionId, 'fake-session');
		t.is(stored?.title, 'fixture prompt');
		t.is(metadata.at(-1)?.runState, 'failed');
	});
}

test('opening untrusted history refuses without persisting a permanent view-only state (CHAT-15, SEC-17)', async t => {
	const {project, store, service, calls} = await fixture(t);
	const thread = seed(project);
	store.threads.save(thread);
	await t.throwsAsync(
		service.openThread({projectId: project.id, threadId: thread.id}),
		{instanceOf: IpcFailure, code: 'DENIED'},
	);
	t.deepEqual(store.threads.get(project.id, thread.id), thread);
	t.deepEqual(calls, []);
});

test('resuming retains the owning thread mode rather than a later project default (DEC-31)', async t => {
	const {project, store, service, supervisor} = await fixture(t, true);
	const thread = seed(project, {
		nanocoderSessionId: 'fake-session',
		mode: 'normal',
	});
	store.threads.save(thread);
	const snapshot = await service.openThread({
		projectId: project.id,
		threadId: thread.id,
	});
	t.is(snapshot.thread.mode, 'normal');
	const connection = supervisor.getConnection(project.id);
	await supervisor.close();
	t.deepEqual(
		fakeEvents(connection.stderr.lines())
			.filter(event => event.method === 'session/set_mode')
			.map(event => (event.params as {modeId: string}).modeId),
		['normal'],
	);
});

test('first prompt retains the new thread captured mode after its project default changes (DEC-31)', async t => {
	const {project, store, service, supervisor} = await fixture(t, true);
	store.projects.save({...project, defaultMode: 'normal'});
	const thread = await service.createThread({projectId: project.id});
	store.projects.save(project);
	await supervisor.ensureProcess(project);
	const connection = supervisor.getConnection(project.id);
	connection.prompt = async () => ({stopReason: 'end_turn'});
	await service.promptThread({
		projectId: project.id,
		threadId: thread.id,
		text: 'fixture prompt',
	});
	t.is(store.threads.get(project.id, thread.id)?.mode, 'normal');
	await supervisor.close();
	t.deepEqual(
		fakeEvents(connection.stderr.lines())
			.filter(event => event.method === 'session/set_mode')
			.map(event => (event.params as {modeId: string}).modeId),
		['normal'],
	);
});

test('thread modes are unavailable from the bare service until the controls are composed (DEC-31)', async t => {
	const f = await fixture(t);
	await t.throwsAsync(
		f.service.setThreadMode({
			projectId: f.project.id,
			threadId: '11111111-1111-4111-8111-111111111111',
			mode: 'plan',
		}),
		{code: 'UNAVAILABLE', message: 'This feature is not available yet'},
	);
});

async function pinFixture(
	t: ExecutionContext,
	mode: string | null,
	stubSessions = true,
) {
	const f = await fixture(t, true);
	if (mode)
		writeFileSync(path.join(f.project.canonicalRoot, '.fake-nanocoder'), mode);
	await f.supervisor.ensureProcess(f.project);
	const connection = f.supervisor.getConnection(f.project.id);
	const pins: Array<[string, boolean]> = [];
	let outcome: 'ok' | 'missing' | 'down' = 'ok';
	connection.pinSession = async (id, pinned) => {
		pins.push([id, pinned]);
		if (outcome === 'missing')
			throw new NanocoderFailure('NOT_FOUND', 'not saved yet');
		if (outcome === 'down') throw new Error('Nanocoder is down');
	};
	if (stubSessions) {
		connection.getSessionOffers = () => ({
			offeredModes: ['normal'],
			configOptions: [],
		});
		connection.resumeSession = async id => ({
			session: {id, mode: 'normal'},
			history: [],
		});
	}
	const thread = seed(f.project, {nanocoderSessionId: 'saved-session'});
	f.store.threads.save(thread);
	return {
		f,
		thread,
		pins,
		outcome: (next: typeof outcome) => {
			outcome = next;
		},
		open: async () => {
			const opened = await f.service.openThread({
				projectId: f.project.id,
				threadId: thread.id,
			});
			await f.service.settlePins();
			return opened;
		},
		unpinned: () => f.store.threads.listUnpinnedSessions().length,
	};
}

test('CHAT-23 opening a saved thread pins its session and remembers that it did (DEC-45)', async t => {
	const p = await pinFixture(t, 'extensions');
	t.is(p.unpinned(), 1);
	const opened = await p.open();
	t.is(opened.thread.runState, 'ready');
	t.deepEqual(p.pins, [['saved-session', true]]);
	t.is(p.unpinned(), 0);
	await p.open();
	t.is(p.pins.length, 1, 'a pinned session is not pinned again');
});

test('CHAT-17 idle shutdown keeps the selected model of an unsent side chat', async t => {
	const {service, project, supervisor, clock, calls} = await fixture(
		t,
		true,
		undefined,
		true,
	);
	const projectId = project.id;
	writeFileSync(
		path.join(project.canonicalRoot, '.fake-nanocoder'),
		'echo-text',
	);
	const main = await service.createThread({projectId});
	await supervisor.ensureProcess(project, main.id);
	const side = await service.createThread({projectId, sideChat: true});
	const target = {projectId, threadId: side.id};
	await service.openThread({...target, prepareModels: true});
	const prepared = supervisor.getConnection(projectId, side.id);
	clock.advance(300_000);
	t.is(supervisor.getConnection(projectId, side.id), prepared);
	t.is(
		(await service.promptThread({...target, text: 'first send'})).stopReason,
		'end_turn',
	);
	t.is(calls.filter(call => call === 'launch').length, 2);
});

test('CHAT-02 closing the app drops an abandoned model selection', async t => {
	const {service, store, project} = await fixture(t, true);
	const thread = await service.createThread({projectId: project.id});
	await service.openThread({
		projectId: project.id,
		threadId: thread.id,
		prepareModels: true,
	});
	t.truthy(store.threads.get(project.id, thread.id)?.nanocoderSessionId);
	service.dispose();
	t.is(store.threads.get(project.id, thread.id), undefined);
	t.is(store.getUiState().activeThreadId, null);
});

test('DEC-62 standalone threads start in the default mode from settings while project threads keep their project default', async t => {
	const f = await fixture(t);
	const workspace = await createStandaloneWorkspace({
		store: f.store,
		userData: f.root,
	}).project();
	f.store.updateSettings({defaultMode: 'plan'});
	const standalone = await f.service.createThread({projectId: workspace.id});
	t.like(standalone, {
		projectId: workspace.id,
		sessionCwd: workspace.canonicalRoot,
		mode: 'plan',
	});
	t.is(
		(await f.service.createThread({projectId: f.project.id})).mode,
		'auto-accept',
	);
	const reused = await f.service.createThread({
		projectId: workspace.id,
		reuseDraftId: standalone.id,
	});
	t.is(reused.id, standalone.id);
	f.store.updateSettings({defaultMode: 'normal'});
	const next = await f.service.createThread({
		projectId: workspace.id,
		reuseDraftId: standalone.id,
	});
	t.not(next.id, standalone.id);
	t.is(next.mode, 'normal');
	t.deepEqual(f.calls, []);
});

test('DEC-62 a standalone thread from an earlier app data folder asks for a new standalone thread', async t => {
	const f = await fixture(t);
	const workspace = await createStandaloneWorkspace({
		store: f.store,
		userData: f.root,
	}).project();
	const thread = await f.service.createThread({projectId: workspace.id});
	const moved = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-threads-moved-')),
	);
	t.teardown(() => rmSync(moved, {recursive: true, force: true}));
	const next = await createStandaloneWorkspace({
		store: f.store,
		userData: moved,
	}).project();
	t.is(next.id, workspace.id);
	f.store.projects.save({...next, trusted: true});
	// A stale draft from the earlier folder is never reused after relocation.
	const replacement = await f.service.createThread({
		projectId: workspace.id,
		reuseDraftId: thread.id,
	});
	t.not(replacement.id, thread.id);
	t.is(replacement.sessionCwd, next.canonicalRoot);
	await t.throwsAsync(
		f.service.openThread({
			projectId: workspace.id,
			threadId: thread.id,
			prepareModels: true,
		}),
		{code: 'DENIED', message: /earlier standalone folder/},
	);
	await t.throwsAsync(
		f.service.promptThread({
			projectId: workspace.id,
			threadId: thread.id,
			text: 'hello',
		}),
		{code: 'DENIED', message: /earlier standalone folder/},
	);
	t.deepEqual(f.calls, []);
});
test('DEC-62 standalone threads cannot schedule background tasks, discover or import saved sessions', async t => {
	const f = await fixture(t, true);
	const workspace = await createStandaloneWorkspace({
		store: f.store,
		userData: f.root,
	}).project();
	const trusted = {...workspace, trusted: true};
	f.store.projects.save(trusted);
	await t.throwsAsync(
		f.service.createThread({
			projectId: workspace.id,
			backgroundRoot: workspace.canonicalRoot,
		}),
		{code: 'DENIED'},
	);
	await f.supervisor.ensureProcess(trusted);
	const connection = f.supervisor.getConnection(workspace.id);
	const drained = deferred<void>();
	const write = connection.stderr.write;
	const check = () => {
		const seen = new Set(
			fakeEvents(connection.stderr.lines()).map(e => e.method),
		);
		if (
			['renameSession', 'timeline/list', 'pinSession'].every(m => seen.has(m))
		)
			drained.resolve();
	};
	connection.stderr.write = chunk => {
		write.call(connection.stderr, chunk);
		check();
	};
	check();
	try {
		await drained.promise;
	} finally {
		connection.stderr.write = write;
	}
	t.true(f.supervisor.getCapabilityGates(workspace.id).features.list.enabled);
	connection.listSessions = async () => ({
		sessions: [discoveryRow(workspace.canonicalRoot)],
	});
	t.deepEqual(await f.service.discoverSessions({projectId: workspace.id}), []);
	await t.throwsAsync(
		f.service.importSession({
			projectId: workspace.id,
			sessionId: 'discovered-session',
		}),
		{code: 'DENIED'},
	);
	t.deepEqual(f.store.threads.list(workspace.id, 'active'), []);
});
