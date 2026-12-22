import {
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
import {createProjectService} from '@/main/projects/project-service';
import {createStandaloneWorkspace} from '@/main/projects/standalone';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import type {ProjectInfo, SupervisorState} from '@/shared/ipc';

async function fixture(t: ExecutionContext, reuseReady = false) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-projects-')),
	);
	const store = await desktopStoreFactory.open({
		databasePath: path.join(root, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	t.teardown(() => {
		store.close();
		rmSync(root, {recursive: true, force: true});
	});
	const calls: string[] = [];
	const announcements: ProjectInfo[] = [];
	const changes: Array<{
		project: ProjectInfo | undefined;
		activeProjectId: string | null;
	}> = [];
	let chosen: string | undefined;
	let picker: (() => Promise<string | undefined>) | undefined;
	let status: SupervisorState['status'] = 'untrusted';
	let beforeProbe: ((project: ProjectInfo) => Promise<void>) | undefined;
	let beforeStop: ((projectId: string) => Promise<void>) | undefined;
	const abort = new AbortController();
	let ready: SupervisorState | undefined;
	const activeProject = {
		readyActiveProject: (id: string) =>
			reuseReady && ready?.projectId === id ? ready : undefined,
	};
	const service = createProjectService({
		...activeProject,
		store,
		standalone: createStandaloneWorkspace({store, userData: root}),
		chooseRoot: () => picker?.() ?? Promise.resolve(chosen),
		signal: () => abort.signal,
		announceProject: project => announcements.push(project),
		projectsChanged: projectId =>
			changes.push({
				project: store.projects.get(projectId),
				activeProjectId: store.getUiState().activeProjectId,
			}),
		supervisor: {
			probeProject: async (project, options) => {
				options?.beginProbe({ownsEntry: () => true, isReady: () => true});
				calls.push('probe');
				await beforeProbe?.(project);
				const state: SupervisorState = {
					projectId: project.id,
					status,
					reason: status === 'untrusted' ? 'Trust cancelled' : null,
					runtime: null,
					agent: null,
					gates: null,
					activeThreadId: null,
					exit: null,
					restart: {attempt: 0, limit: 0, nextAttemptAt: null},
				};
				ready = state.status === 'ready' ? state : undefined;
				return state;
			},
			stop: async projectId => {
				calls.push('stop');
				await beforeStop?.(projectId);
				return {} as SupervisorState;
			},
		},
	});
	return {
		root,
		store,
		calls,
		announcements,
		changes,
		service,
		abort,
		picker: (callback: () => Promise<string | undefined>) => {
			picker = callback;
		},
		beforeStop: (callback: (projectId: string) => Promise<void>) => {
			beforeStop = callback;
		},
		outcome: (value: SupervisorState['status']) => {
			status = value;
		},
		beforeProbe: (callback: (project: ProjectInfo) => Promise<void>) => {
			beforeProbe = callback;
		},
		choose: (folder: string | undefined) => {
			chosen = folder;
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

test('picker cancellation does not save or start a project (CHAT-01)', async t => {
	const {service, store, calls} = await fixture(t);
	t.deepEqual(await service.addProject({}), {status: 'cancelled'});
	t.deepEqual(store.projects.list(), []);
	t.deepEqual(calls, []);
});

for (const changed of [false, true]) {
	test(`opening a ${changed ? 'replaced' : 'missing'} root refuses before a probe (SEC-17)`, async t => {
		const {root, choose, service, store, calls} = await fixture(t);
		const folder = path.join(root, 'project');
		mkdirSync(folder);
		choose(folder);
		const added = await service.addProject({});
		if (added.status !== 'selected') return t.fail();
		renameSync(folder, `${folder}-moved`);
		if (changed)
			symlinkSync(
				`${folder}-moved`,
				folder,
				process.platform === 'win32' ? 'junction' : 'dir',
			);
		const error = await t.throwsAsync(
			service.openProject({projectId: added.project.id}),
			{instanceOf: IpcFailure},
		);
		t.is((error as IpcFailure).code, 'DENIED');
		t.false(store.projects.get(added.project.id)?.trusted);
		t.deepEqual(calls, []);
	});
}

test('an untrusted outcome keeps desktop trust false without opening a session (DEC-30)', async t => {
	const {root, choose, service, store, calls} = await fixture(t);
	choose(root);
	const added = await service.addProject({});
	if (added.status !== 'selected') return t.fail();
	store.projects.save({...added.project, trusted: true});
	t.deepEqual(await service.openProject({projectId: added.project.id}), {
		status: 'untrusted',
		message: 'Trust cancelled',
	});
	t.false(store.projects.get(added.project.id)?.trusted);
	t.deepEqual(calls, ['probe']);
});

test('reopening refuses a ready project whose folder became unavailable after validation (SEC-17)', async t => {
	const {root, choose, service, outcome, calls, store} = await fixture(t, true);
	choose(root);
	const added = await service.addProject({});
	if (added.status !== 'selected') return t.fail();
	outcome('ready');
	const request = {projectId: added.project.id};
	await service.openProject(request);
	const get = store.projects.get.bind(store.projects);
	let reads = 0;
	store.projects.get = id => {
		const project = get(id);
		if (++reads === 2 && project) return {...project, availability: 'missing'};
		return project;
	};
	await t.throwsAsync(service.openProject(request), {code: 'DENIED'});
	t.deepEqual(calls, ['probe']);
});

test('a root changed during trust confirmation cannot retain a running process or gain trust (SEC-03)', async t => {
	const {root, choose, service, store, outcome, beforeProbe, calls} =
		await fixture(t);
	const folder = path.join(root, 'project');
	mkdirSync(folder);
	choose(folder);
	const added = await service.addProject({});
	if (added.status !== 'selected') return t.fail();
	outcome('ready');
	beforeProbe(async () => {
		renameSync(folder, `${folder}-moved`);
		symlinkSync(
			`${folder}-moved`,
			folder,
			process.platform === 'win32' ? 'junction' : 'dir',
		);
	});
	const error = await t.throwsAsync(
		service.openProject({projectId: added.project.id}),
		{instanceOf: IpcFailure},
	);
	t.is((error as IpcFailure).code, 'DENIED');
	t.false(store.projects.get(added.project.id)?.trusted);
	t.deepEqual(calls, ['probe', 'stop']);
});

test('a new project starts in the default mode from preferences, and an added one keeps its own (DEC-31)', async t => {
	const {root, choose, service, store} = await fixture(t);
	store.updateSettings({defaultMode: 'plan'});
	const folder = path.join(root, 'project');
	mkdirSync(folder);
	choose(folder);
	const added = await service.addProject({});
	t.is(added.status, 'selected');
	if (added.status !== 'selected') return;
	t.is(added.project.defaultMode, 'plan');
	t.is(store.projects.get(added.project.id)?.defaultMode, 'plan');
	store.updateSettings({defaultMode: 'architect'});
	choose(folder);
	const again = await service.addProject({});
	t.is(again.status, 'selected');
	if (again.status !== 'selected') return;
	t.is(again.project.id, added.project.id);
	t.is(again.project.defaultMode, 'plan');
});

for (const kind of ['missing', 'file', 'relative'] as const) {
	test(`adding a ${kind} picker result is refused without saving or launching (SEC-03)`, async t => {
		const {root, choose, service, store, calls} = await fixture(t);
		const selected = kind === 'relative' ? '.' : path.join(root, kind);
		if (kind === 'file') writeFileSync(selected, 'fixture');
		choose(selected);
		const error = await t.throwsAsync(service.addProject({}), {
			instanceOf: IpcFailure,
		});
		t.is((error as IpcFailure).code, 'DENIED');
		t.deepEqual(store.projects.list(), []);
		t.deepEqual(calls, []);
	});
}

for (const kind of ['cancelled', 'missing', 'file', 'duplicate'] as const) {
	test(`a ${kind} locate selection leaves the original project untouched (SEC-03)`, async t => {
		const {root, choose, service, store, calls} = await fixture(t);
		choose(root);
		const added = await service.addProject({});
		if (added.status !== 'selected') return t.fail();
		const target = path.join(root, kind);
		if (kind === 'file') writeFileSync(target, 'fixture');
		if (kind === 'duplicate') {
			mkdirSync(target);
			choose(target);
			await service.addProject({});
		}
		choose(kind === 'cancelled' ? undefined : target);
		if (kind === 'cancelled') {
			t.deepEqual(await service.locateProject({projectId: added.project.id}), {
				status: 'cancelled',
			});
		} else {
			const error = await t.throwsAsync(
				service.locateProject({projectId: added.project.id}),
				{instanceOf: IpcFailure},
			);
			t.is((error as IpcFailure).code, 'DENIED');
		}
		t.deepEqual(store.projects.get(added.project.id), added.project);
		t.deepEqual(calls, []);
	});
}

test('concurrent picker operations are refused rather than opening another dialog (SEC-17)', async t => {
	const {service, picker, store} = await fixture(t);
	const entered = deferred<void>();
	const selected = deferred<string | undefined>();
	let first = true;
	picker(() => {
		if (!first) return Promise.resolve(undefined);
		first = false;
		entered.resolve();
		return selected.promise;
	});
	const pending = service.addProject({});
	await entered.promise;
	try {
		const error = await t.throwsAsync(service.addProject({}), {
			instanceOf: IpcFailure,
		});
		t.is((error as IpcFailure).code, 'BUSY');
	} finally {
		selected.resolve(undefined);
		await pending;
	}
	t.is(store.projects.list().length, 0);
});

test('a late picker selection after renderer detachment cannot save or launch (SEC-17)', async t => {
	const {root, service, picker, abort, store, calls} = await fixture(t);
	const selected = deferred<string | undefined>();
	picker(() => selected.promise);
	const request = service.addProject({});
	abort.abort();
	selected.resolve(root);
	const error = await t.throwsAsync(request, {instanceOf: IpcFailure});
	t.is((error as IpcFailure).code, 'AGENT_UNAVAILABLE');
	t.is(store.projects.list().length, 0);
	t.deepEqual(calls, []);
});

test('picker failures return a fixed refusal without exposing their inputs (SEC-07)', async t => {
	const {service, picker} = await fixture(t);
	picker(async () => {
		throw new Error('fixture-sensitive-value');
	});
	const error = await t.throwsAsync(service.addProject({}), {
		instanceOf: IpcFailure,
	});
	t.false(error?.message.includes('fixture-sensitive-value'));
});

test('DEC-62 the standalone folder is never added or located as a project', async t => {
	const {root, choose, service, store, changes} = await fixture(t);
	const workspace = await service.getStandaloneProject({});
	t.is(workspace.scope, 'standalone');
	t.is(workspace.canonicalRoot, path.join(root, 'standalone'));
	const inside = path.join(workspace.canonicalRoot, 'inside');
	mkdirSync(inside);
	for (const folder of [workspace.canonicalRoot, inside]) {
		choose(folder);
		await t.throwsAsync(service.addProject({}), {code: 'DENIED'});
	}
	const folder = path.join(root, 'project');
	mkdirSync(folder);
	choose(folder);
	const added = await service.addProject({});
	if (added.status !== 'selected') return t.fail();
	t.is(added.project.scope, 'project');
	choose(inside);
	await t.throwsAsync(service.locateProject({projectId: added.project.id}), {
		code: 'DENIED',
	});
	choose(folder);
	await t.throwsAsync(service.locateProject({projectId: workspace.id}), {
		code: 'DENIED',
	});
	t.is(store.projects.get(added.project.id)?.canonicalRoot, folder);
	t.like(store.projects.get(workspace.id), {
		canonicalRoot: workspace.canonicalRoot,
		scope: 'standalone',
	});
	t.deepEqual(
		changes.map(change => change.project?.id),
		[added.project.id],
	);
});

test('DEC-62 the standalone path is refused as a project before its workspace exists', async t => {
	const {root, choose, service, store} = await fixture(t);
	const folder = path.join(root, 'standalone');
	const inside = path.join(folder, 'inside');
	mkdirSync(inside, {recursive: true});
	for (const chosen of [folder, inside]) {
		choose(chosen);
		await t.throwsAsync(service.addProject({}), {
			code: 'DENIED',
			message: /kept for standalone threads/,
		});
	}
	t.deepEqual(store.projects.list(), []);
	const project = path.join(root, 'project');
	mkdirSync(project);
	choose(project);
	const added = await service.addProject({});
	if (added.status !== 'selected') return t.fail();
	choose(inside);
	await t.throwsAsync(service.locateProject({projectId: added.project.id}), {
		code: 'DENIED',
		message: /kept for standalone threads/,
	});
	t.deepEqual(
		store.projects.list().map(item => item.canonicalRoot),
		[project],
	);
});
test('DEC-62 opening the standalone workspace takes the same trust probe and re-checks its folder (DEC-30)', async t => {
	const {root, service, store, calls, outcome} = await fixture(t);
	const workspace = await service.getStandaloneProject({});
	t.deepEqual(await service.openProject({projectId: workspace.id}), {
		status: 'untrusted',
		message: 'Trust cancelled',
	});
	t.false(store.projects.get(workspace.id)?.trusted);
	outcome('ready');
	const opened = await service.openProject({projectId: workspace.id});
	if (opened.status !== 'opened') return t.fail();
	t.true(opened.project.trusted);
	t.is(opened.project.scope, 'standalone');
	t.deepEqual(calls, ['probe', 'probe']);
	rmSync(workspace.canonicalRoot, {recursive: true});
	const elsewhere = path.join(root, 'elsewhere');
	mkdirSync(elsewhere);
	symlinkSync(
		elsewhere,
		workspace.canonicalRoot,
		process.platform === 'win32' ? 'junction' : 'dir',
	);
	await t.throwsAsync(service.openProject({projectId: workspace.id}), {
		code: 'DENIED',
	});
	t.deepEqual(calls, ['probe', 'probe']);
});

test('DEC-62 without an app data folder there is no standalone workspace', async t => {
	const {store} = await fixture(t);
	const service = createProjectService({
		store,
		chooseRoot: async () => undefined,
		supervisor: {
			probeProject: async () => ({}) as SupervisorState,
			stop: async () => ({}) as SupervisorState,
		},
	});
	await t.throwsAsync(service.getStandaloneProject({}), {code: 'UNAVAILABLE'});
	t.deepEqual(store.projects.list(), []);
});
