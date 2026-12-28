import {randomUUID} from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {IpcFailure} from '@/main/ipc/handle-request';
import {type ConnectOptions} from '@/main/nanocoder/acp-client';
import {FakeClock} from '@/main/nanocoder/fixtures/fake-clock';
import {
	fakeProject,
	fakeRuntime,
	removeFakeProjects,
} from '@/main/nanocoder/fixtures/fake-project';
import {connectProject} from '@/main/nanocoder/open-project';
import {ProjectSupervisor} from '@/main/nanocoder/supervisor';
import {createStandaloneWorkspace} from '@/main/projects/standalone';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {selectedRestartThread} from '@/main/threads/thread-resume';
import {createThreadService} from '@/main/threads/thread-service';
import {THREAD_UNDO_MS} from '@/main/threads/thread-undo';
import type {ProjectEvent, ProjectInfo, ThreadUndoOffer} from '@/shared/ipc';

const runtime = {
	...fakeRuntime,
	version: '9.9.9',
	nodeVersion: process.version,
	source: 'override' as const,
};
const project = (mode?: string): ProjectInfo => {
	const root = fakeProject(mode);
	return {
		id: randomUUID(),
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'fake',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope: 'project',
		createdAt: '',
		lastOpenedAt: '',
	};
};
const make = (
	options: Partial<ConstructorParameters<typeof ProjectSupervisor>[0]> = {},
) =>
	new ProjectSupervisor({
		resolveRuntime: async () => ({ok: true, runtime}),
		clientInfo: {name: 'test', version: '0.0.0'},
		confirmTrust: async () => false,
		...options,
	});

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

function nextEvent(
	supervisor: ProjectSupervisor,
	matches: (event: ProjectEvent) => boolean,
) {
	return new Promise<ProjectEvent>(resolve => {
		const unsubscribe = supervisor.subscribe(event => {
			if (!matches(event)) return;
			unsubscribe();
			resolve(event);
		});
	});
}

test.after.always(removeFakeProjects);

async function liveChats(t: ExecutionContext) {
	const chosen = {
		...project(),
		createdAt: '2026-10-29T12:00:00.000Z',
		lastOpenedAt: '2026-10-29T12:00:00.000Z',
	};
	const projectId = chosen.id;
	writeFileSync(path.join(chosen.canonicalRoot, '.fake-mcp-http'), '');
	const store = await desktopStoreFactory.open({
		databasePath: path.join(fakeProject(), 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	store.projects.save(chosen);
	const released: string[] = [];
	const supervisor = make({
		env: {...process.env, NANOCODER_TEST_SCOPED_SESSIONS: '1'},
		threadOffline: (_projectId, threadId) => threads.threadOffline(threadId),
		recover: (...args) => threads.restore(...args),
		mcpServers: () => ({
			ready: () => true,
			lease: () => {
				let session = '';
				return {
					server: {
						type: 'http',
						name: 'fixture',
						url: 'http://127.0.0.1:1/mcp',
						headers: [],
					},
					bind: id => {
						session = id;
					},
					release: () => released.push(session),
				};
			},
		}),
	});
	const offers: ThreadUndoOffer[] = [];
	const recovered: string[] = [];
	const undoClock = new FakeClock();
	const threads = createThreadService({
		store,
		supervisor,
		undoClock,
		onUndoOffered: offer => offers.push(offer),
		validateBeforePrepare: (_lease, thread, reason) => {
			if (reason === 'restore') recovered.push(thread.id);
		},
	});
	t.teardown(async () => {
		await supervisor.close();
		threads.dispose();
		store.close();
	});
	const open = async () => {
		const thread = await threads.createThread({projectId});
		const request = {projectId, threadId: thread.id};
		await threads.openThread({...request, prepareModels: true});
		return request;
	};
	const first = await open();
	const second = await open();
	return {
		chosen,
		projectId,
		store,
		supervisor,
		threads,
		first,
		second,
		recovered,
		released,
		offers,
		undoClock,
	};
}

test('CHAT-14 removing a chat revokes only its child and preserves Undo and later import', async t => {
	const f = await liveChats(t);
	const {projectId, supervisor, threads, first, second} = f;
	const sibling = supervisor.getConnection(projectId, second.threadId);
	const {nanocoderSessionId: sessionId} = (
		await threads.getThreadSnapshot(first)
	).thread;
	if (!sessionId) return t.fail('Missing saved session');
	await threads.removeThread(first);
	t.deepEqual(f.released, [sessionId]);
	t.is(supervisor.getState(projectId, first.threadId).status, 'stopped');
	t.is(supervisor.getConnection(projectId, second.threadId), sibling);
	t.is(selectedRestartThread(f.store, f.chosen), second.threadId);
	await t.throwsAsync(threads.importSession({projectId, sessionId}), {
		code: 'BUSY',
	});
	const restored = await threads.undoThreadChange(f.offers[0]);
	t.is(restored.thread.nanocoderSessionId, sessionId);
	await threads.openThread(first);
	const child = supervisor.getConnection(projectId, first.threadId);
	const close = child.close.bind(child);
	const release = deferred<void>();
	child.close = async () => {
		await release.promise;
		await close();
	};
	const removing = threads.removeThread(first);
	sibling.listSessions = async () => ({
		sessions: [{sessionId, cwd: f.chosen.canonicalRoot}],
	});
	try {
		f.undoClock.advance(THREAD_UNDO_MS);
		t.is(selectedRestartThread(f.store, f.chosen), undefined);
		await threads.discoverSessions({projectId});
		await t.throwsAsync(threads.importSession({projectId, sessionId}), {
			code: 'BUSY',
		});
	} finally {
		release.resolve();
		await removing;
	}
	const imported = await threads.importSession({projectId, sessionId});
	t.not(imported.id, first.threadId);
	await threads.openThread({projectId, threadId: imported.id});
	t.is(supervisor.getState(projectId, first.threadId).status, 'stopped');
	t.is(supervisor.getState(projectId, imported.id).status, 'ready');
	t.deepEqual(f.released, [sessionId, sessionId]);
});

test('ACP-17 explicit restart recovers only the selected chat, never the first ready sibling', async t => {
	const f = await liveChats(t);
	const {projectId, supervisor, threads, first, second} = f;
	const restart = () =>
		supervisor.restart(f.chosen, selectedRestartThread(f.store, f.chosen));
	await threads.archiveThread({...first, archived: true});
	const previous = supervisor.getConnection(projectId, second.threadId);
	t.is((await restart()).status, 'ready');
	t.deepEqual(f.recovered, [second.threadId]);
	t.not(supervisor.getConnection(projectId, second.threadId), previous);
	t.is(supervisor.getState(projectId, first.threadId).status, 'stopped');
	await threads.archiveThread({...second, archived: true});
	t.is((await restart()).status, 'ready');
	t.deepEqual(f.recovered, [second.threadId]);
	t.is(supervisor.getState(projectId, second.threadId).status, 'stopped');
});

test('CHAT-17 trust refusal for a new child invalidates the existing project processes', async t => {
	const supervisor = make();
	t.teardown(() => supervisor.close());
	const chosen = project();
	await supervisor.ensureProcess(chosen, 'trusted');
	writeFileSync(
		path.join(chosen.canonicalRoot, '.fake-nanocoder'),
		'untrusted',
	);
	t.is((await supervisor.ensureProcess(chosen, 'refused')).status, 'untrusted');
	t.is(supervisor.getState(chosen.id).status, 'untrusted');
	t.throws(() => supervisor.getConnection(chosen.id, 'trusted'), {
		code: 'AGENT_UNAVAILABLE',
	});
});

test('CHAT-17 idle shutdown only reaps unused siblings, leaving a running turn alone', async t => {
	const clock = new FakeClock();
	const offline = deferred<string>();
	const supervisor = make({
		clock,
		idleTimeoutMs: 200,
		activity: (_id, threadId) => ({
			openSessions: threadId ? 0 : 1,
			runningTurn: false,
			lastActivityAt: 0,
			preparing: false,
		}),
		threadOffline: (_id, threadId) => offline.resolve(threadId),
	});
	t.teardown(() => supervisor.close());
	const chosen = project('wait-for-cancel');
	await supervisor.ensureProcess(chosen, 'busy');
	await supervisor.ensureProcess(chosen, 'idle');
	const first = supervisor.getConnection(chosen.id, 'busy');
	const {id} = await first.newSession('normal');
	const turn = supervisor.prompt(chosen.id, id, 'wait', undefined, 'busy');
	clock.advance(200);
	t.is(await offline.promise, 'idle');
	t.is(supervisor.getConnection(chosen.id, 'busy'), first);
	await supervisor.cancel(chosen.id, id);
	t.is((await turn).stopReason, 'cancelled');
	clock.advance(1000);
	t.is(supervisor.getConnection(chosen.id, 'busy'), first);
});

test('CHAT-17 forcing one stuck chat to stop does not block siblings, but stopping the whole project does', async t => {
	const clock = new FakeClock();
	const supervisor = make({
		clock,
		cancelGraceMs: 200,
		connect: options => connectProject({...options, shutdownGraceMs: 30}),
	});
	const release = deferred<void>();
	t.teardown(async () => {
		release.resolve();
		await supervisor.close();
	});
	const chosen = project('ignore-cancel');
	await supervisor.ensureProcess(chosen, 'a');
	const first = supervisor.getConnection(chosen.id, 'a');
	const {id} = await first.newSession('normal');
	const entered = deferred<void>();
	const close = first.close.bind(first);
	first.close = async () => {
		entered.resolve();
		await release.promise;
		return close();
	};
	const turn = supervisor.prompt(chosen.id, id, 'stuck', undefined, 'a');
	const cancel = supervisor.cancel(chosen.id, id);
	clock.advance(200);
	t.deepEqual(await turn, {stopReason: 'cancelled'});
	await entered.promise;
	t.is((await supervisor.ensureProcess(chosen, 'b')).status, 'ready');
	release.resolve();
	await cancel;
	t.is(supervisor.getState(chosen.id, 'a').status, 'stopped');
	t.is(supervisor.getState(chosen.id, 'b').status, 'ready');
	const second = supervisor.getConnection(chosen.id, 'b');
	t.is((await supervisor.ensureProcess(chosen, 'a')).status, 'ready');
	t.not(supervisor.getConnection(chosen.id, 'a'), first);
	t.is(supervisor.getConnection(chosen.id, 'b'), second);
	const stop = supervisor.stop(chosen.id);
	t.throws(() => supervisor.ensureProcess(chosen, 'c'), {code: 'BUSY'});
	await stop;
	t.is(supervisor.getState(chosen.id).status, 'stopped');
});

test('the native trust confirmer receives only the main-owned canonical project root (DEC-30)', async t => {
	const chosen = {...project('untrusted'), trusted: false};
	const roots: string[] = [];
	const supervisor = make({
		confirmTrust: async (_refusal, root) => {
			roots.push(root);
			return false;
		},
	});
	t.teardown(() => supervisor.close());
	t.is((await supervisor.probeProject(chosen)).status, 'untrusted');
	t.deepEqual(roots, [chosen.canonicalRoot]);
});

for (const delivery of ['pending', 'rejected']) {
	test(`ACP-09 cancellation still stops a stuck turn when the write is ${delivery}`, async t => {
		const clock = new FakeClock();
		const supervisor = make({
			clock,
			cancelGraceMs: 500,
			connect: options => connectProject({...options, shutdownGraceMs: 30}),
		});
		t.teardown(() => supervisor.close());
		const chosen = project('ignore-cancel');
		await supervisor.ensureProcess(chosen);
		const connection = supervisor.getConnection(chosen.id);
		const {id} = await connection.newSession('normal');
		connection.cancel = () =>
			delivery === 'pending'
				? new Promise<void>(() => {})
				: Promise.reject(new Error('closed'));
		const turn = supervisor.prompt(chosen.id, id, 'never ends');
		const cancel = supervisor.cancel(chosen.id, id);
		cancel.catch(() => {});
		clock.advance(499);
		t.is(supervisor.getState(chosen.id).status, 'ready');
		clock.advance(1);
		t.deepEqual(await turn, {stopReason: 'cancelled'});
		await new Promise(resolve => setImmediate(resolve));
		t.not(supervisor.getState(chosen.id).status, 'ready');
		await cancel;
		t.is(supervisor.getState(chosen.id).status, 'stopped');
		t.is((await supervisor.ensureProcess(chosen)).status, 'ready');
	});
}

test('permissions outside the active session are cancelled instead of becoming hidden approvals', async t => {
	let request: ConnectOptions['onPermission'];
	let approvals = 0;
	const supervisor = make({
		connect: options => {
			request = options.onPermission;
			return connectProject(options);
		},
	});
	t.teardown(() => supervisor.close());
	const chosen = project();
	supervisor.subscribe(event => {
		if (event.type === 'turn' && event.events[0].type === 'permission')
			approvals++;
	});
	await supervisor.ensureProcess(chosen);
	const ask = request;
	if (!ask) throw new Error('Missing permission handler');
	const permission = {
		sessionId: 'other-session',
		toolCall: {toolCallId: 'other'},
		options: [{optionId: 'allow', name: 'Allow', kind: 'allow_once' as const}],
	};
	t.deepEqual(await ask(permission), {outcome: {outcome: 'cancelled'}});
	const {id} = await supervisor.getConnection(chosen.id).newSession('normal');
	const waiting = nextEvent(
		supervisor,
		event => event.type === 'turn' && event.events[0].type === 'permission',
	);
	const turn = supervisor.prompt(chosen.id, id, 'live');
	await waiting;
	t.deepEqual(await ask(permission), {outcome: {outcome: 'cancelled'}});
	t.is(approvals, 1);
	await supervisor.cancel(chosen.id, id);
	await turn;
});

test('a turn that ends normally withdraws its leftover approvals (ACP-10)', async t => {
	let request: ConnectOptions['onPermission'];
	const supervisor = make({
		connect: options => {
			request = options.onPermission;
			return connectProject(options);
		},
	});
	t.teardown(() => supervisor.close());
	const chosen = project();
	const closed: string[] = [];
	supervisor.subscribe(event => {
		if (event.type !== 'turn') return;
		for (const item of event.events)
			if (item.type === 'permission-closed') closed.push(item.id);
	});
	await supervisor.ensureProcess(chosen);
	const ask = request;
	if (!ask) throw new Error('Missing permission handler');
	const {id} = await supervisor.getConnection(chosen.id).newSession('normal');
	const waiting = nextEvent(
		supervisor,
		event => event.type === 'turn' && event.events[0].type === 'permission',
	);
	const turn = supervisor.prompt(chosen.id, id, 'live');
	const shown = (await waiting) as Extract<ProjectEvent, {type: 'turn'}>;
	const first = shown.events[0];
	if (first.type !== 'permission') throw new Error('Missing permission');
	const leftover = ask({
		sessionId: id,
		toolCall: {toolCallId: 'leftover'},
		options: [{optionId: 'allow', name: 'Allow', kind: 'allow_once' as const}],
	});
	t.true(supervisor.answerPermission(chosen.id, id, first.request.id, 'allow'));
	t.is((await turn).stopReason, 'end_turn');
	t.deepEqual(await leftover, {outcome: {outcome: 'cancelled'}});
	t.is(closed.length, 2);
});

test('refuses untrusted metadata and roots that are missing, relative or changed', async t => {
	const supervisor = make();
	t.teardown(() => supervisor.close());
	const chosen = project();
	t.throws(() => supervisor.ensureProcess({...chosen, trusted: false}), {
		instanceOf: IpcFailure,
	});
	t.throws(
		() => supervisor.ensureProcess({...chosen, availability: 'missing'}),
		{instanceOf: IpcFailure},
	);
	t.throws(
		() => supervisor.ensureProcess({...chosen, canonicalRoot: 'relative'}),
		{instanceOf: IpcFailure},
	);
	const state = await supervisor.ensureProcess({
		...chosen,
		sessionCwd: fakeProject(),
	});
	t.is(state.status, 'failed');
	t.regex(state.reason ?? '', /canonical project root changed/);
	t.throws(() => supervisor.getConnection(chosen.id), {instanceOf: IpcFailure});
});

const symlinkTest = process.platform === 'win32' ? test.skip : test;

symlinkTest(
	'refuses a saved canonical root that now resolves through a link',
	async t => {
		const supervisor = make();
		t.teardown(() => supervisor.close());
		const chosen = project();
		const link = `${fakeProject()}/linked`;
		symlinkSync(chosen.canonicalRoot, link, 'dir');
		const state = await supervisor.ensureProcess({
			...chosen,
			canonicalRoot: link,
			sessionCwd: link,
		});
		t.is(state.status, 'failed');
		t.regex(state.reason ?? '', /canonical project root changed/);
	},
);

test('refuses old package versions before any process or trust launch', async t => {
	let starts = 0;
	const supervisor = make({
		resolveRuntime: async () => ({
			ok: true,
			runtime: {...runtime, version: '1.30.0'},
		}),
		connect: async () => {
			starts++;
			throw new Error('Must not launch');
		},
	});
	t.teardown(() => supervisor.close());
	const chosen = project();
	const state = await supervisor.ensureProcess(chosen);
	t.is(state.status, 'unsupported');
	t.regex(state.reason ?? '', /below the minimum 1.31.0/);
	t.is(starts, 0);
	t.true(
		Object.values(supervisor.getCapabilityGates(chosen.id).features).every(
			g => !g.enabled && !!g.reason,
		),
	);
});

test('a published-like 1.31.0 fails preflight before opening a project or asking for trust (ACP-20)', async t => {
	let confirmations = 0;
	const supervisor = make({
		resolveRuntime: async () => ({
			ok: true,
			runtime: {...runtime, version: '1.31.0'},
		}),
		confirmTrust: async () => {
			confirmations++;
			return true;
		},
	});
	t.teardown(() => supervisor.close());
	const chosen = project();
	const state = await supervisor.ensureProcess(chosen);
	t.is(state.status, 'unsupported');
	t.regex(state.reason ?? '', /could not verify.*directory trust check/i);
	t.is(confirmations, 0);
	t.is(state.agent, null);
	t.throws(() => supervisor.getConnection(chosen.id), {instanceOf: IpcFailure});
});

test('the pre-launch guard independently rejects ..tools runtimes from an injected resolver', async t => {
	for (const which of ['cli', 'node']) {
		const chosen = {...project(), trusted: false};
		const file = path.join(
			chosen.canonicalRoot,
			'..tools',
			which === 'cli' ? 'nanocoder/dist/cli.js' : 'node',
		);
		mkdirSync(path.dirname(file), {recursive: true});
		writeFileSync(file, '');
		let launches = 0;
		let confirmations = 0;
		const supervisor = make({
			resolveRuntime: async () => ({
				ok: true,
				runtime: {
					...runtime,
					...(which === 'cli' ? {cliPath: file} : {nodePath: file}),
				},
			}),
			connect: async options => {
				await options.beforeLaunch?.();
				launches++;
				return connectProject(options);
			},
			confirmTrust: async () => {
				confirmations++;
				return true;
			},
		});
		t.teardown(() => supervisor.close());
		const state = await supervisor.probeProject(chosen);
		t.is(state.status, 'failed', which);
		t.regex(state.reason ?? '', /runtime changed or is inside/);
		t.is(launches, 0);
		t.is(confirmations, 0);
	}
});

test('trust refusal never restarts automatically and cancellation never grants trust', async t => {
	let starts = 0;
	let confirmations = 0;
	const supervisor = make({
		connect: options => {
			starts++;
			return connectProject(options);
		},
		confirmTrust: async () => {
			confirmations++;
			return false;
		},
		env: {...process.env, NANOCODER_TRUST_DIRECTORY: '1'},
	});
	t.teardown(() => supervisor.close());
	const chosen = project('untrusted');
	t.is(
		(await supervisor.probeProject({...chosen, trusted: false})).status,
		'untrusted',
	);
	await new Promise(resolve => setImmediate(resolve));
	t.is(starts, 1);
	t.is(confirmations, 1);
	t.is(supervisor.getState(chosen.id).restart.limit, 0);
});

test('DEC-62 the launch check runs before every start and before trust is saved', async t => {
	const refused = project('untrusted');
	const checked: string[] = [];
	let refuse = false;
	const supervisor = make({
		prepareLaunch: candidate => ({
			verifyLaunch: async () => {
				checked.push(candidate.id);
				if (refuse)
					throw new IpcFailure(
						'DENIED',
						'The standalone workspace changed; open it again',
					);
			},
			confirmTrust: ask => ask,
		}),
		confirmTrust: async () => {
			refuse = true;
			return true;
		},
	});
	t.teardown(() => supervisor.close());
	const state = await supervisor.probeProject(refused);
	t.is(state.status, 'failed');
	t.regex(state.reason ?? '', /standalone workspace changed/);
	t.false(existsSync(`${refused.canonicalRoot}/.fake-trusted`));
	t.true(checked.length > 1);
	t.true(checked.every(id => id === refused.id));
	const blocked = project();
	let launches = 0;
	const stopped = make({
		prepareLaunch: () => ({
			verifyLaunch: async () => {
				throw new IpcFailure(
					'DENIED',
					'This folder is kept for standalone threads',
				);
			},
			confirmTrust: ask => ask,
		}),
		connect: async options => {
			launches++;
			return connectProject(options);
		},
	});
	t.teardown(() => stopped.close());
	t.is((await stopped.ensureProcess(blocked)).status, 'failed');
	t.is(launches, 0);
});

(process.platform === 'win32' ? test.skip : test)(
	'DEC-62 concurrent project confirmation never lets a replaced standalone folder receive automatic trust',
	async t => {
		const userData = realpathSync.native(
			mkdtempSync(path.join(tmpdir(), 'nd-sup-standalone-')),
		);
		t.teardown(() => rmSync(userData, {recursive: true, force: true}));
		const store = await desktopStoreFactory.open({
			databasePath: path.join(userData, 'desktop.sqlite'),
			driver: createNodeSqliteDriver(),
		});
		t.teardown(() => store.close());
		const workspace = createStandaloneWorkspace({store, userData});
		const standalone = await workspace.project();
		const now = new Date().toISOString();
		const other = {
			...project('untrusted'),
			createdAt: now,
			lastOpenedAt: now,
		};
		store.projects.save(other);

		const standaloneConfirmed = deferred<void>();
		const allowBeforeGrant = deferred<void>();
		const otherConfirmed = deferred<void>();
		let standaloneGranted = false;

		const supervisor = make({
			prepareLaunch: workspace.forLaunch,
			confirmTrust: async (_refusal, root) => {
				if (root === other.canonicalRoot) {
					otherConfirmed.resolve();
					return false;
				}
				return false;
			},
			connect: async options => {
				if (options.root !== standalone.canonicalRoot)
					return connectProject(options);
				const ok = await options.confirmTrust({
					reason: 'not-trusted',
					summary: 'Directory is not trusted.',
					reviewed: {
						status: 'not-trusted',
						summary: null,
						fingerprint: 'fingerprint-1',
					},
				});
				t.true(ok);
				standaloneConfirmed.resolve();
				await allowBeforeGrant.promise;
				await options.beforeLaunch?.();
				standaloneGranted = true;
				return {status: 'untrusted', message: 'unexpected grant'};
			},
		});
		t.teardown(() => supervisor.close());

		const standaloneProbe = supervisor.probeProject(standalone);
		await standaloneConfirmed.promise;
		const otherProbe = supervisor.probeProject(other);
		await otherConfirmed.promise;
		// Swap the standalone directory for a fresh empty directory (different inode, same fingerprint).
		renameSync(standalone.canonicalRoot, `${standalone.canonicalRoot}-old`);
		mkdirSync(standalone.canonicalRoot, {mode: 0o700});
		allowBeforeGrant.resolve();

		const [standaloneState, otherState] = await Promise.all([
			standaloneProbe,
			otherProbe,
		]);
		t.is(standaloneState.status, 'failed');
		t.regex(standaloneState.reason ?? '', /standalone workspace changed/);
		t.false(standaloneGranted);
		t.is(otherState.status, 'untrusted');
	},
);

test('ACP-22 each project process gets the browser server scoped to that project, and the gate reports it', async t => {
	const chosen = project();
	writeFileSync(path.join(chosen.canonicalRoot, '.fake-mcp-http'), '');
	const asked: string[] = [];
	const supervisor = make({
		mcpServers: projectId => {
			asked.push(projectId);
			return {ready: () => true, lease: () => undefined};
		},
	});
	t.teardown(() => supervisor.close());
	const state = await supervisor.ensureProcess(chosen);
	t.deepEqual(asked, [chosen.id]);
	t.deepEqual(state.gates?.features.browserControl, {
		enabled: true,
		reason: null,
	});
	t.true(supervisor.getConnection(chosen.id).browserServer);
});

test('ACP-22 without a running browser server the gate stays off with its reason', async t => {
	const chosen = project();
	writeFileSync(path.join(chosen.canonicalRoot, '.fake-mcp-http'), '');
	const supervisor = make({mcpServers: () => undefined});
	t.teardown(() => supervisor.close());
	const state = await supervisor.ensureProcess(chosen);
	t.deepEqual(state.gates?.features.browserControl, {
		enabled: false,
		reason: 'The desktop browser server is not running for this project.',
	});
});

test('BRW-18 every project process reads the Nanocoder browser setting through the supervisor', async t => {
	const chosen = project();
	let seen: ConnectOptions['disabledTools'];
	const disabledTools = () => ['browser'];
	const supervisor = make({
		disabledTools,
		connect: async options => {
			seen = options.disabledTools;
			return connectProject(options);
		},
	});
	t.teardown(() => supervisor.close());
	await supervisor.ensureProcess(chosen);
	t.is(seen, disabledTools);
});

const SITE_QUESTION = {
	title: 'Let the agent use https://example.com in the in-app browser?',
	options: [
		{id: 'thread', name: 'allow for this chat', kind: 'allow_once' as const},
		{id: 'block', name: 'block', kind: 'reject_once' as const},
	],
};

test('DEC-58 only a live Desktop schedule question carries the trusted folder and accepts one decision', async t => {
	const supervisor = make();
	t.teardown(() => supervisor.close());
	const chosen = project();
	await supervisor.ensureProcess(chosen);
	const {id} = await supervisor.getConnection(chosen.id).newSession('normal');
	const proposal = {
		title: 'Schedule this task?',
		schedule: {instructions: 'Summarise recent commits.'},
		options: [{id: 'schedule', name: 'Schedule', kind: 'allow_once' as const}],
	};
	const nextRequest = () =>
		nextEvent(
			supervisor,
			event => event.type === 'turn' && event.events[0].type === 'permission',
		).then(event => {
			if (event.type !== 'turn' || event.events[0].type !== 'permission')
				throw new Error('Expected permission');
			return event.events[0].request;
		});
	t.is(await supervisor.askDesktop(chosen.id, id, proposal), null);
	const ordinary = nextRequest();
	const turn = supervisor.prompt(chosen.id, id, 'run');
	t.is((await ordinary).schedule, undefined);
	t.is(await supervisor.askDesktop(chosen.id, 'other', proposal), null);
	const proposed = nextRequest();
	const answer = supervisor.askDesktop(chosen.id, id, proposal);
	const request = await proposed;
	t.deepEqual(request.schedule, {
		...proposal.schedule,
		projectId: chosen.id,
		root: chosen.canonicalRoot,
	});
	t.false(supervisor.answerPermission(chosen.id, id, request.id, 'always'));
	t.true(supervisor.answerPermission(chosen.id, id, request.id, 'schedule'));
	t.false(supervisor.answerPermission(chosen.id, id, request.id, 'schedule'));
	t.is(await answer, 'schedule');
	const pending = supervisor.askDesktop(chosen.id, id, proposal);
	await supervisor.cancel(chosen.id, id);
	t.is(await pending, null);
	await turn;
});

test('BRW-13 a desktop question appears in the active turn of its own chat and returns only the offered answer', async t => {
	const supervisor = make();
	t.teardown(() => supervisor.close());
	const chosen = project();
	await supervisor.ensureProcess(chosen);
	const {id} = await supervisor.getConnection(chosen.id).newSession('normal');
	t.is(await supervisor.askDesktop(chosen.id, id, SITE_QUESTION), null);
	const nanocoderAsks = nextEvent(
		supervisor,
		event => event.type === 'turn' && event.events[0].type === 'permission',
	);
	const turn = supervisor.prompt(chosen.id, id, 'run');
	await nanocoderAsks;
	const desktopAsks = nextEvent(
		supervisor,
		event =>
			event.type === 'turn' &&
			event.events[0].type === 'permission' &&
			event.events[0].request.title === SITE_QUESTION.title,
	);
	const answer = supervisor.askDesktop(chosen.id, id, SITE_QUESTION);
	const event = await desktopAsks;
	if (event.type !== 'turn' || event.events[0].type !== 'permission')
		throw new Error('Expected permission');
	const {request} = event.events[0];
	t.deepEqual(
		request.options.map(option => option.id),
		['thread', 'block'],
	);
	t.is(
		await supervisor.askDesktop(chosen.id, 'other-session', SITE_QUESTION),
		null,
	);
	t.false(supervisor.answerPermission(chosen.id, id, request.id, 'always'));
	t.true(supervisor.answerPermission(chosen.id, id, request.id, 'thread'));
	t.is(await answer, 'thread');
	await supervisor.cancel(chosen.id, id);
	await turn;
});

test('BRW-14 a desktop question withdrawn by the user, or by cancelling the turn, answers nothing', async t => {
	const supervisor = make();
	t.teardown(() => supervisor.close());
	const chosen = project();
	await supervisor.ensureProcess(chosen);
	const {id} = await supervisor.getConnection(chosen.id).newSession('normal');
	const nanocoderAsks = nextEvent(
		supervisor,
		event => event.type === 'turn' && event.events[0].type === 'permission',
	);
	const turn = supervisor.prompt(chosen.id, id, 'run');
	await nanocoderAsks;
	const controller = new AbortController();
	const withdrawn = supervisor.askDesktop(
		chosen.id,
		id,
		SITE_QUESTION,
		controller.signal,
	);
	controller.abort();
	t.is(await withdrawn, null);
	const pending = supervisor.askDesktop(chosen.id, id, SITE_QUESTION);
	await supervisor.cancel(chosen.id, id);
	t.is(await pending, null);
	await turn;
	t.is(supervisor.sessionMode(chosen.id, id), 'normal');
	t.is(supervisor.sessionMode(chosen.id, 'other'), undefined);
});

test('REL-02 a bundled runtime shows as bundled with no untested warning, and an override of the same build still warns', async t => {
	const bundled = make({
		resolveRuntime: async () => ({
			ok: true,
			runtime: {...runtime, source: 'bundled' as const},
		}),
	});
	t.teardown(() => bundled.close());
	const first = project();
	const bundledState = await bundled.ensureProcess(first);
	t.is(bundledState.gates?.versionPolicy.status, 'bundled');
	t.is(bundledState.gates?.versionPolicy.reason, null);
	const overridden = make();
	t.teardown(() => overridden.close());
	const second = project();
	const overrideState = await overridden.ensureProcess(second);
	t.is(overrideState.gates?.versionPolicy.status, 'untested');
});
