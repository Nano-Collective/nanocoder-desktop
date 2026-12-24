import test from 'ava';
import {
	isArrivingStandalone,
	isScopeReady,
	readRecentProjects,
	resolveActiveProject,
	restoredProject,
	shouldConfirmProjectSwitch,
	supportsStandaloneAutoArrival,
} from '@/renderer/project-refresh';
import type {DesktopApi} from '@/shared/desktop-api';
import type {ProjectInfo, UiState} from '@/shared/ipc';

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
