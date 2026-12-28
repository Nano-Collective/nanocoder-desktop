import test from 'ava';
import {createProjectControls} from '@/main/controls/project-controls';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {
	NanocoderConnection,
	SessionOffers,
} from '@/main/nanocoder/acp-client';
import {createSessionControls} from '@/main/nanocoder/session-controls';
import {createProjectOperations} from '@/main/threads/project-operations';
import {CONFIG_UNCERTAINTY_REASON} from '@/shared/control-reasons';
import type {ProjectControls, ProjectInfo, ThreadInfo} from '@/shared/ipc';

function fixture(
	perSessionModel = false,
	confirmProvider?: () => Promise<boolean>,
) {
	const project: ProjectInfo = {
		id: 'project',
		canonicalRoot: '/fixture',
		sessionCwd: '/fixture',
		displayName: 'fixture',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope: 'project',
		createdAt: '',
		lastOpenedAt: '',
	};
	const thread: ThreadInfo = {
		id: 'thread',
		projectId: project.id,
		sessionCwd: '/fixture',
		nanocoderSessionId: 'session',
		title: 'fixture',
		archiveState: 'active',
		runState: 'ready',
		lastActivityAt: '',
		mode: 'normal',
		viewOnlyReason: null,
	};
	const projects = new Map([[project.id, project]]);
	const threads = new Map([[thread.id, thread]]);
	let offers: SessionOffers = {
		offeredModes: ['normal', 'plan', 'yolo'],
		configOptions: [
			{
				id: 'provider',
				name: 'provider',
				currentValue: 'a',
				options: [
					{name: 'a', value: 'a'},
					{name: 'b', value: 'b'},
				],
			},
			{
				id: 'model',
				name: 'model',
				currentValue: 'old',
				options: [
					{name: 'old', value: 'old'},
					{name: 'confirmed', value: 'confirmed'},
				],
			},
		],
	};
	const calls: unknown[][] = [];
	const listCalls: Array<string | undefined> = [];
	let startList = async (provider?: string) => ({
		providers: ['a', 'b'],
		provider: provider ?? 'a',
		model: 'old',
		models: ['old', 'newer'],
	});
	let mutate = async (): Promise<SessionOffers> => {
		const next = structuredClone(offers);
		if (next.configOptions?.[0]) next.configOptions[0].currentValue = 'b';
		if (next.configOptions?.[1])
			next.configOptions[1].currentValue = 'confirmed';
		offers = next;
		return structuredClone(next);
	};
	const ready = new Set<string>();
	const offersBySession = new Map<string, SessionOffers>();
	const rawOptions = (model = 'old') =>
		offers.configOptions?.map(option => ({
			...option,
			type: 'select',
			category: 'model',
			currentValue: option.id === 'model' ? model : option.currentValue,
		}));
	const notifications = createSessionControls({
		isReady: sessionId => ready.has(sessionId),
		isPrompting: () => false,
		setReady: () => {},
		setMode: async () => undefined,
		setConfigOption: async () => undefined,
		failure: (_code, message) => new Error(message),
	});
	const connection = {
		agent: {
			root: '/fixture',
			capabilities: {perSessionModel, startModels: true},
		},
		listModels: async (provider?: string) => {
			listCalls.push(provider);
			return startList(provider);
		},
		getSessionOffers: (sessionId: string) =>
			structuredClone(offersBySession.get(sessionId) ?? offers),
		observeConfigOptions: (
			observer: Parameters<typeof notifications.observeConfigOptions>[0],
		) =>
			notifications.observeConfigOptions({
				isCurrentSession: observer.isCurrentSession,
				onChange: sessionId => {
					const confirmed = notifications.getSessionOffers(sessionId);
					if (!confirmed) throw new Error('fixture notification was not ready');
					offers = confirmed;
					observer.onChange(sessionId);
				},
			}),
		setConfigOption: (sessionId: string, id: string, value: string) => {
			calls.push([sessionId, id, value]);
			return mutate();
		},
	} as unknown as NanocoderConnection;
	const connections = new Map([[thread.id, connection]]);
	const getConnection = (id: string, threadId?: string) =>
		id === project.id ? connections.get(threadId ?? thread.id) : undefined;
	const operations = createProjectOperations({
		getProject: id => projects.get(id),
		getThread: (projectId, id) => {
			const row = threads.get(id);
			return row?.projectId === projectId ? row : undefined;
		},
		getConnection,
	});
	const published: ProjectControls[] = [];
	const admissions: string[] = [];
	let canonicalise = async (path: string) => path;
	const controls = createProjectControls({
		confirmProvider,
		ensureModelProcess: async () => {},
		operations,
		runProjectOperation: (projectId, kind, work, scope) => {
			admissions.push(kind);
			return operations.runProjectOperation(projectId, kind, work, scope);
		},
		getProject: id => projects.get(id),
		getThread: (projectId, id) => {
			const row = threads.get(id);
			return row?.projectId === projectId ? row : undefined;
		},
		getConnection,
		publishControls: snapshot => published.push(snapshot),
		canonicalise: path => canonicalise(path),
	});
	const observe = (row = thread, child = connection) =>
		operations.runProjectOperation(project.id, 'prepare', async lease => {
			await operations.runOwnedStep(lease, async () => {
				connections.set(row.id, child);
				ready.add(row.nanocoderSessionId ?? '');
				notifications.remember(
					row.nanocoderSessionId ?? '',
					offers.offeredModes.map(id => ({id})),
					rawOptions(),
				);
				controls.onSessionPrepared({
					lease,
					thread: row,
					connection: child,
					session: {id: row.nanocoderSessionId ?? '', mode: 'normal'},
					source: 'new',
				});
			});
		});
	const request = (value = 'b') => ({
		projectId: project.id,
		revision: controls.getProjectControls({projectId: project.id}).revision,
		configId: 'provider' as const,
		value,
	});
	return {
		project,
		thread,
		projects,
		threads,
		connections,
		connection,
		operations,
		controls,
		calls,
		listCalls,
		startList: (next: typeof startList) => {
			startList = next;
		},
		published,
		admissions,
		observe,
		request,
		notify: (sessionId = 'session', model = 'confirmed') =>
			notifications.updateConfigOptions(sessionId, rawOptions(model)),
		canonicalise: (next: typeof canonicalise) => {
			canonicalise = next;
		},
		mutate: (next: typeof mutate) => {
			mutate = next;
		},
		offers: (next: SessionOffers) => {
			offers = next;
		},
		sessionOffers: (sessionId: string, next: SessionOffers) => {
			offersBySession.set(sessionId, next);
		},
	};
}

test('config changes enter through ThreadService tracked operation admission (CHAT-17)', async t => {
	const f = fixture();
	await f.observe();
	await f.controls.setProjectConfigOption(f.request());
	t.deepEqual(f.admissions, ['config']);
});

test('CHAT-17 a provider write owns the project until the confirmed RPC settles', async t => {
	const f = fixture(false, async () => true);
	const projectId = f.project.id;
	f.connection.addProvider = async () => {
		await t.throwsAsync(
			f.operations.runProjectOperation(projectId, 'prompt', async () => {}, {
				threadId: f.thread.id,
			}),
			{code: 'BUSY'},
		);
	};
	t.true(
		await f.controls.addProvider({
			projectId,
			preset: 'Google',
			model: 'example',
		}),
	);
	t.false(f.operations.isBusy(projectId));
});

test('CHAT-10 temporary provider requests need the same live owner before and after confirmation', async t => {
	let confirmations = 0;
	let calls = 0;
	const f = fixture(false, async () => {
		confirmations++;
		f.connections.set(f.thread.id, {...f.connection});
		return true;
	});
	f.connection.providerSetup = async () => {
		calls++;
		return {models: []};
	};
	const input = {
		projectId: f.project.id,
		request: {
			action: 'discover',
			scope: 'session',
			template: 'custom',
			answers: {},
		},
	} as const;
	for (const threadId of [undefined, 'unknown'])
		await t.throwsAsync(f.controls.providerSetup({...input, threadId}), {
			code: 'DENIED',
		});
	t.is(confirmations, 0);
	await t.throwsAsync(
		f.controls.providerSetup({...input, threadId: f.thread.id}),
		{code: 'DENIED'},
	);
	t.is(confirmations, 1);
	t.is(calls, 0);
});

test('CHAT-10 rejected key verification leaves shared model discovery available', async t => {
	const f = fixture(false, async () => true);
	const projectId = f.project.id;
	f.connection.providerSetup = async () => ({verificationError: 'credentials'});
	await f.controls.providerSetup({
		projectId,
		threadId: f.thread.id,
		request: {
			action: 'save',
			scope: 'session',
			template: 'custom',
			answers: {},
		},
	});
	t.deepEqual((await f.controls.listStartModels({projectId})).providers, [
		'a',
		'b',
	]);
});

test('CHAT-17 a background chat config notification refreshes its offers while the main selection stays put', async t => {
	const f = fixture();
	await f.observe();
	const projectId = f.project.id;
	const peer = {...f.thread, id: 'peer', nanocoderSessionId: 'other'};
	f.threads.set(peer.id, peer);
	await f.observe(peer);
	f.controls.selectThread(projectId, f.thread.id);
	const get = (threadId: string) =>
		f.controls.getProjectControls({projectId, threadId});
	const before = get(peer.id);
	f.sessionOffers('session', {
		offeredModes: ['normal', 'plan', 'yolo'],
		configOptions: get(f.thread.id).configOptions,
	});
	const published = f.published.length;
	f.notify('other');
	t.not(get(peer.id).revision, before.revision);
	t.true(f.published.length > published);
	t.is(f.controls.getProjectControls({projectId}).threadId, f.thread.id);
});

test('ACP-14 an unconfirmed change locks only the affected child', async t => {
	const f = fixture();
	await f.observe();
	const peer = {...f.thread, id: 'peer', nanocoderSessionId: 'other'};
	f.threads.set(peer.id, peer);
	await f.observe(peer, {...f.connection});
	const projectId = f.project.id;
	const get = (threadId: string) =>
		f.controls.getProjectControls({projectId, threadId});
	const before = get(peer.id);
	f.mutate(async () => {
		throw new Error('lost confirmation');
	});
	await t.throwsAsync(
		f.controls.setProjectConfigOption({
			projectId,
			threadId: f.thread.id,
			revision: get(f.thread.id).revision,
			configId: 'provider',
			value: 'b',
		}),
		{code: 'AGENT_UNAVAILABLE'},
	);
	t.is(get(f.thread.id).modelGate.reason, CONFIG_UNCERTAINTY_REASON);
	t.deepEqual(get(f.thread.id).configOptions, []);
	t.true(before.modelGate.enabled);
	t.deepEqual(get(peer.id), before);
});

test('CHAT-17 stopping two children together releases both config subscriptions', async t => {
	const f = fixture();
	await f.observe();
	const stopped: string[] = [];
	for (const id of ['one', 'two']) {
		const row = {...f.thread, id, nanocoderSessionId: id};
		f.threads.set(id, row);
		await f.observe(row, {
			...f.connection,
			observeConfigOptions: () => () => stopped.push(id),
		});
	}
	f.connections.delete('one');
	f.connections.delete('two');
	f.controls.invalidateThread(f.project.id, 'one');
	f.controls.invalidateThread(f.project.id, 'two');
	t.deepEqual(stopped, ['one', 'two']);
});

test('a root check that fails refuses with a fixed message before any config RPC (ACP-14 SEC-07)', async t => {
	const f = fixture();
	await f.observe();
	f.canonicalise(async () => {
		throw new Error('ENOENT /secret/root');
	});
	await t.throwsAsync(f.controls.setProjectConfigOption(f.request()), {
		code: 'DENIED',
		message: 'The project root changed; locate and trust it again',
	});
	t.deepEqual(f.calls, []);
});

test('DEC-51 refuses to list models when the agent did not advertise them', async t => {
	const f = fixture();
	(f.connection.agent.capabilities as {startModels: boolean}).startModels =
		false;
	const error = await t.throwsAsync(
		f.controls.listStartModels({projectId: f.project.id}),
	);
	t.is((error as {code?: string}).code, 'UNSUPPORTED');
	t.deepEqual(f.listCalls, []);
});

test('DEC-62 standalone projects refuse project-scoped provider setup before confirmation', async t => {
	let confirmations = 0;
	const f = fixture(false, async () => {
		confirmations++;
		return true;
	});
	f.projects.set(f.project.id, {...f.project, scope: 'standalone'});
	let setupCalls = 0;
	f.connection.providerSetup = async req => {
		setupCalls++;
		if (req.action === 'templates') return {templates: []};
		return {models: [], added: 'Demo'};
	};
	for (const action of ['discover', 'save'] as const) {
		await t.throwsAsync(
			f.controls.providerSetup({
				projectId: f.project.id,
				request: {
					action,
					template: 'custom',
					scope: 'project',
					answers: {
						providerName: 'Demo',
						baseUrl: 'http://localhost:1234',
						model: 'm',
					},
				},
			}),
			{instanceOf: IpcFailure, code: 'DENIED'},
		);
	}
	t.is(confirmations, 0);
	t.is(setupCalls, 0);
	t.deepEqual(
		await f.controls.providerSetup({
			projectId: f.project.id,
			request: {action: 'templates'},
		}),
		{templates: []},
	);
	await f.controls.providerSetup({
		projectId: f.project.id,
		request: {
			action: 'save',
			template: 'custom',
			scope: 'user',
			answers: {
				providerName: 'Demo',
				baseUrl: 'http://localhost:1234',
				model: 'm',
			},
		},
	});
	t.is(confirmations, 1);
	t.is(setupCalls, 2);
});
