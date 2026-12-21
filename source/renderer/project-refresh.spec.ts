import test from 'ava';
import {
	isArrivingStandalone,
	isScopeReady,
	readNanocoderRuntime,
	readRecentProjects,
	resolveActiveProject,
	restoredProject,
	shouldConfirmProjectSwitch,
	subscribeProjectRefresh,
	supportsStandaloneAutoArrival,
} from '@/renderer/project-refresh';
import {runtimeSetup} from '@/renderer/runtime-setup';
import type {DesktopApi} from '@/shared/desktop-api';
import type {IpcResult, ProjectEvent, ProjectInfo, UiState} from '@/shared/ipc';

const project: ProjectInfo = {
	id: '11111111-1111-4111-8111-111111111111',
	canonicalRoot: '/fixture',
	sessionCwd: '/fixture',
	displayName: 'fixture',
	trusted: false,
	defaultMode: 'normal',
	availability: 'available',
	createdAt: '',
	lastOpenedAt: '',
	scope: 'project',
};
const ui = (activeProjectId: string | null): UiState => ({
	window: {width: 1240, height: 900, x: null, y: null, maximised: false},
	activeProjectId,
	activeThreadId: null,
	openThreadIds: [],
	inspector: null,
	bottomPanel: null,
});
const changed = (sequence: number, projectId = project.id): ProjectEvent => ({
	type: 'projects-changed',
	projectId,
	sequence,
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return {promise, resolve, reject};
}

function reader() {
	let sequence = 0;
	let mounted = true;
	const state = {
		projects: [] as ProjectInfo[],
		activeProjectId: null as string | null,
		standalone: null as ProjectInfo | null,
		errors: [] as string[],
	};
	const loads: unknown[][] = [];
	return {
		state,
		loads,
		unmount: () => {
			mounted = false;
		},
		refresh: (
			desktop: Pick<DesktopApi, 'listProjects' | 'getUiState'> &
				Partial<Pick<DesktopApi, 'getStandaloneProject'>>,
		) => {
			const request = ++sequence;
			return readRecentProjects(
				{
					getStandaloneProject: async () => ({
						ok: false,
						error: {code: 'UNAVAILABLE', message: 'unset', retryable: false},
					}),
					...desktop,
				},
				{
					current: () => mounted && request === sequence,
					projects: value => {
						state.projects = value;
					},
					activeProject: value => {
						state.activeProjectId = value;
					},
					standalone: value => {
						state.standalone = value;
					},
					failed: message => state.errors.push(message),
					loaded: (...args) => loads.push(args),
				},
			);
		},
	};
}

test('project changes refresh across projects but stale, duplicate and turn sequences do not', async t => {
	let receive!: (event: ProjectEvent) => void;
	let stopped = false;
	let refreshes = 0;
	const unsubscribe = subscribeProjectRefresh(
		{
			onProjectEvent: listener => {
				receive = listener;
				return () => {
					stopped = true;
				};
			},
		},
		async () => {
			refreshes++;
		},
	);
	receive(changed(2));
	receive(changed(2));
	receive(changed(1));
	t.is(refreshes, 1);
	receive({
		type: 'turn',
		projectId: project.id,
		threadId: 'thread',
		sequence: 100,
		events: [],
	});
	receive(changed(3));
	receive({
		type: 'thread-removed',
		projectId: project.id,
		threadId: 'thread',
		sequence: 5,
	});
	receive(changed(4));
	t.is(refreshes, 2);
	receive(changed(1, '22222222-2222-4222-8222-222222222222'));
	receive({type: 'project', projectId: project.id, sequence: 6, project});
	receive({type: 'project-removed', projectId: project.id, sequence: 7});
	t.is(refreshes, 5);
	const state = {
		projectId: project.id,
		status: 'ready' as const,
		reason: null,
		runtime: null,
		agent: null,
		gates: null,
		activeThreadId: null,
		exit: null,
		restart: {attempt: 0, limit: 0, nextAttemptAt: null},
	};
	receive({type: 'supervisor', projectId: project.id, sequence: 8, state});
	t.is(refreshes, 5);
	receive({
		type: 'supervisor',
		projectId: project.id,
		sequence: 9,
		state: {...state, status: 'untrusted'},
	});
	t.is(refreshes, 6);
	unsubscribe();
	receive(changed(10));
	t.true(stopped);
	t.is(refreshes, 6);
});

test('a late empty startup response cannot overwrite newer projects or active scope', async t => {
	const oldList = deferred<IpcResult<ProjectInfo[]>>();
	const oldUi = deferred<IpcResult<UiState>>();
	const {state, refresh} = reader();
	const initial = refresh({
		listProjects: () => oldList.promise,
		getUiState: () => oldUi.promise,
	});
	await refresh({
		listProjects: async () => ({ok: true, value: [project]}),
		getUiState: async () => ({ok: true, value: ui(project.id)}),
	});
	oldList.resolve({ok: true, value: []});
	oldUi.resolve({ok: true, value: ui(null)});
	await initial;
	t.deepEqual(state.projects, [project]);
	t.is(state.activeProjectId, project.id);
	t.deepEqual(state.errors, []);
});

test('stale rejected reads and unmounted reads cannot change state or report errors', async t => {
	const rejected = deferred<IpcResult<ProjectInfo[]>>();
	const {state, refresh, unmount} = reader();
	const initial = refresh({
		listProjects: () => rejected.promise,
		getUiState: async () => ({ok: true, value: ui(null)}),
	});
	await refresh({
		listProjects: async () => ({ok: true, value: [project]}),
		getUiState: async () => ({ok: true, value: ui(project.id)}),
	});
	rejected.reject(new Error('old read'));
	await initial;
	const late = deferred<IpcResult<ProjectInfo[]>>();
	const pending = refresh({
		listProjects: () => late.promise,
		getUiState: async () => ({ok: true, value: ui(null)}),
	});
	unmount();
	late.resolve({ok: true, value: []});
	await pending;
	t.deepEqual(state.projects, [project]);
	t.is(state.activeProjectId, project.id);
	t.deepEqual(state.errors, []);
});

test('current read refusals and failures remain visible without replacing projects', async t => {
	const {state, refresh} = reader();
	await refresh({
		listProjects: async () => ({
			ok: false,
			error: {
				code: 'UNAVAILABLE',
				message: 'fixture refusal',
				retryable: false,
			},
		}),
		getUiState: async () => ({ok: true, value: ui(project.id)}),
	});
	await refresh({
		listProjects: async () => {
			throw new Error('not exposed');
		},
		getUiState: async () => ({ok: true, value: ui(null)}),
	});
	t.deepEqual(state.projects, []);
	t.is(state.activeProjectId, project.id);
	t.deepEqual(state.errors, [
		'fixture refusal',
		'recent projects are unavailable',
	]);
});

test('the saved active project is reopened at start-up only while it is trusted and available', t => {
	const trusted = {...project, trusted: true};
	t.is(restoredProject([trusted], trusted.id), trusted.id);
	t.is(restoredProject([trusted], null), null);
	t.is(restoredProject([project], project.id), null);
	t.is(
		restoredProject([{...trusted, availability: 'missing'}], trusted.id),
		null,
	);
	t.is(
		restoredProject([trusted], '22222222-2222-4222-8222-222222222222'),
		null,
	);
});

const standalone: ProjectInfo = {
	...project,
	id: '33333333-3333-4333-8333-333333333333',
	canonicalRoot: '/data/standalone',
	sessionCwd: '/data/standalone',
	displayName: 'Standalone',
	trusted: true,
	scope: 'standalone',
};

test('DEC-62 a refresh reports the standalone project the list leaves out, and a refused read keeps the last one quietly', async t => {
	const {state, refresh, loads} = reader();
	await refresh({
		listProjects: async () => ({ok: true, value: [project]}),
		getUiState: async () => ({ok: true, value: ui(standalone.id)}),
		getStandaloneProject: async () => ({ok: true, value: standalone}),
	});
	t.deepEqual(state.projects, [project]);
	t.deepEqual(state.standalone, standalone);
	t.is(state.activeProjectId, standalone.id);
	t.deepEqual(loads, [[[project], standalone.id, standalone]]);
	await refresh({
		listProjects: async () => ({ok: true, value: [project]}),
		getUiState: async () => ({ok: true, value: ui(project.id)}),
		getStandaloneProject: async () => ({
			ok: false,
			error: {code: 'UNAVAILABLE', message: 'no folder', retryable: false},
		}),
	});
	t.deepEqual(state.standalone, standalone);
	t.deepEqual(state.errors, []);
	t.deepEqual(loads[1], [[project], project.id, null]);
});

test('DEC-62 the saved standalone scope is reopened at start-up under the same trust and availability rule', t => {
	t.is(restoredProject([project], standalone.id, standalone), standalone.id);
	t.is(
		restoredProject([project], standalone.id, {...standalone, trusted: false}),
		null,
	);
	t.is(
		restoredProject([project], standalone.id, {
			...standalone,
			availability: 'changed',
		}),
		null,
	);
	t.is(restoredProject([project], standalone.id, null), null);
	t.is(restoredProject([project], standalone.id), null);
});

test('DEC-62 ACP-20 standalone automatic arrival requires Nanocoder 1.32.0 or later', t => {
	t.true(supportsStandaloneAutoArrival('1.32.0'));
	t.true(supportsStandaloneAutoArrival('1.32.1'));
	t.true(supportsStandaloneAutoArrival('2.0.0'));
	t.true(supportsStandaloneAutoArrival('9.9.9'));
	t.true(supportsStandaloneAutoArrival('1.32.0+build.1'));
	t.false(supportsStandaloneAutoArrival('1.31.0'));
	t.false(supportsStandaloneAutoArrival('1.31.9'));
	t.false(supportsStandaloneAutoArrival('1.30.0'));
	t.false(supportsStandaloneAutoArrival('1.32.0-beta.1'));
	t.false(supportsStandaloneAutoArrival('invalid'));
	t.false(supportsStandaloneAutoArrival('99999999999999999.0.0'));
	t.false(supportsStandaloneAutoArrival(null));
});

test('DEC-62 active scope resolution fails closed when an activeProjectId is unresolved', t => {
	const resolvedStandalone = resolveActiveProject(
		standalone.id,
		[project],
		standalone,
	);
	t.is(resolvedStandalone.currentProject, standalone);
	t.true(resolvedStandalone.isStandalone);
	t.is(resolvedStandalone.folderProject, undefined);
	t.is(resolvedStandalone.folderProjectId, null);

	const resolvedFolder = resolveActiveProject(
		project.id,
		[project],
		standalone,
	);
	t.is(resolvedFolder.currentProject, project);
	t.false(resolvedFolder.isStandalone);
	t.is(resolvedFolder.folderProject, project);
	t.is(resolvedFolder.folderProjectId, project.id);

	// If getStandaloneProject fails while ui_state points at standalone, never treat it as a folder project.
	const unresolved = resolveActiveProject(standalone.id, [project], null);
	t.is(unresolved.currentProject, undefined);
	t.false(unresolved.isStandalone);
	t.is(unresolved.folderProject, undefined);
	t.is(unresolved.folderProjectId, null);
});

test('DEC-62 standalone arrival suppresses welcome only while startup or launch is in flight, never after refused restoration', t => {
	const base = {
		infoLoaded: true,
		infoAvailable: true,
		recoveredDatabase: false,
		runtimeLoaded: true,
		autoArrivalSupported: true,
		projectsLoaded: true,
		projectsLoadFailed: false,
		projectCount: 0,
		standaloneAvailable: true,
		autoArrived: false,
		projectPending: false,
		projectId: null as string | null,
		isStandalone: false,
		hasThread: false,
		hasWorkspaceError: false,
		processStatus: null as
			| 'stopped'
			| 'starting'
			| 'ready'
			| 'stopping'
			| 'failed'
			| 'untrusted'
			| 'unsupported'
			| null,
	};

	t.true(isArrivingStandalone({...base, infoLoaded: false}));
	t.false(isArrivingStandalone({...base, infoAvailable: false}));
	t.true(isArrivingStandalone({...base, runtimeLoaded: false}));
	t.true(isArrivingStandalone({...base, projectsLoaded: false}));
	t.false(
		isArrivingStandalone({
			...base,
			projectsLoaded: false,
			projectsLoadFailed: true,
			standaloneAvailable: false,
		}),
	);
	t.true(isArrivingStandalone(base));
	t.true(
		isArrivingStandalone({...base, autoArrived: true, projectPending: true}),
	);
	t.false(isArrivingStandalone({...base, autoArrived: true}));
	t.false(isArrivingStandalone({...base, autoArrivalSupported: false}));
	t.false(isArrivingStandalone({...base, recoveredDatabase: true}));

	// Refused standalone restoration leaves projectId set with no active launch or process.
	t.false(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectId: standalone.id,
			isStandalone: true,
			processStatus: null,
		}),
	);
	t.false(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectId: standalone.id,
			isStandalone: true,
			processStatus: 'untrusted',
		}),
	);
	t.false(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectId: standalone.id,
			isStandalone: true,
			processStatus: 'failed',
		}),
	);

	// Active restoration or starting/ready launch before the first thread arrives keeps welcome hidden.
	t.true(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectPending: true,
			projectId: standalone.id,
			isStandalone: true,
		}),
	);
	t.true(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectId: standalone.id,
			isStandalone: true,
			processStatus: 'starting',
		}),
	);
	t.true(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectId: standalone.id,
			isStandalone: true,
			processStatus: 'ready',
		}),
	);
	t.false(
		isArrivingStandalone({
			...base,
			autoArrived: true,
			projectId: standalone.id,
			isStandalone: true,
			processStatus: 'ready',
			hasThread: true,
		}),
	);

	// Even when getStandaloneProject succeeded, a getUiState failure must not suppress Welcome.
	t.false(
		isArrivingStandalone({
			...base,
			projectsLoaded: false,
			projectsLoadFailed: true,
			standaloneAvailable: true,
		}),
	);
});

test('DEC-62 a refused getUiState read reports failure and does not mark hydration loaded', async t => {
	const {state, refresh, loads} = reader();
	await refresh({
		listProjects: async () => ({ok: true, value: []}),
		getUiState: async () => ({
			ok: false,
			error: {
				code: 'UNAVAILABLE',
				message: 'ui state unavailable',
				retryable: false,
			},
		}),
		getStandaloneProject: async () => ({ok: true, value: standalone}),
	});
	t.deepEqual(state.projects, []);
	t.deepEqual(state.standalone, standalone);
	t.deepEqual(state.errors, ['ui state unavailable']);
	t.deepEqual(loads, []);
});

test('DEC-62 model discovery waits for confirmed trust and completed project opening', t => {
	t.true(
		isScopeReady({
			processStatus: 'ready',
			project: standalone,
			connecting: false,
			projectPending: false,
		}),
	);
	t.false(
		isScopeReady({
			processStatus: 'ready',
			project: {...standalone, trusted: false},
			connecting: false,
			projectPending: false,
		}),
	);
	t.false(
		isScopeReady({
			processStatus: 'ready',
			project: standalone,
			connecting: false,
			projectPending: true,
		}),
	);
	t.false(
		isScopeReady({
			processStatus: 'ready',
			project: {...standalone, availability: 'changed'},
			connecting: false,
			projectPending: false,
		}),
	);
	t.false(
		isScopeReady({
			processStatus: 'ready',
			project: standalone,
			connecting: true,
			projectPending: false,
		}),
	);
	t.false(
		isScopeReady({
			processStatus: 'starting',
			project: standalone,
			connecting: false,
			projectPending: false,
		}),
	);
	t.false(
		isScopeReady({
			processStatus: 'ready',
			project: undefined,
			connecting: false,
			projectPending: false,
		}),
	);
});

test('a rejected runtime lookup becomes a retryable failure until a later check succeeds', async t => {
	let calls = 0;
	const desktop = {
		getNanocoderRuntime: async () => {
			calls++;
			if (calls === 1) throw new Error('ipc channel unavailable');
			return {
				ok: true as const,
				value: {
					nodePath: '/opt/node/bin/node',
					nodeVersion: 'v22.1.0',
					cliPath: '/opt/nanocoder/dist/cli.js',
					version: '1.32.0',
					source: 'path' as const,
				},
			};
		},
	};
	const failed = await readNanocoderRuntime(desktop);
	t.deepEqual(failed, {
		ok: false,
		error: {
			code: 'UNAVAILABLE',
			message: 'Nanocoder runtime details could not be checked',
			retryable: true,
		},
	});
	t.deepEqual(runtimeSetup(failed, {isPackaged: false}), {
		label: 'review runtime',
		reason: 'Nanocoder runtime details could not be checked',
		steps: null,
	});
	const recovered = await readNanocoderRuntime(desktop);
	t.true(recovered.ok);
	if (recovered.ok) t.is(recovered.value.version, '1.32.0');
});

test('FILE-13 reopening the active project asks to confirm unsaved work whenever it is not already ready', t => {
	const trustedProject: ProjectInfo = {...project, trusted: true};
	const otherId = '33333333-3333-4333-8333-333333333333';

	// Already-ready active project re-activation is a no-op in main, so no discard prompt.
	t.false(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: trustedProject.id,
			relocate: false,
			activeProject: trustedProject,
			processStatus: 'ready',
			connecting: false,
		}),
	);

	// Reopening the active project after an ACP stop/failure or while untrusted/connecting must confirm.
	t.true(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: trustedProject.id,
			relocate: false,
			activeProject: trustedProject,
			processStatus: 'failed',
			connecting: false,
		}),
	);
	t.true(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: trustedProject.id,
			relocate: false,
			activeProject: trustedProject,
			processStatus: 'stopped',
			connecting: false,
		}),
	);
	t.true(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: trustedProject.id,
			relocate: false,
			activeProject: {...trustedProject, trusted: false},
			processStatus: 'ready',
			connecting: false,
		}),
	);
	t.true(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: trustedProject.id,
			relocate: false,
			activeProject: trustedProject,
			processStatus: 'ready',
			connecting: true,
		}),
	);

	// Switching to another project or relocating the active project always confirms; relocating another project does not.
	t.true(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: otherId,
			relocate: false,
			activeProject: trustedProject,
			processStatus: 'ready',
			connecting: false,
		}),
	);
	t.true(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: trustedProject.id,
			relocate: true,
			activeProject: trustedProject,
			processStatus: 'ready',
			connecting: false,
		}),
	);
	t.false(
		shouldConfirmProjectSwitch({
			activeProjectId: trustedProject.id,
			targetProjectId: otherId,
			relocate: true,
			activeProject: trustedProject,
			processStatus: 'ready',
			connecting: false,
		}),
	);
});
