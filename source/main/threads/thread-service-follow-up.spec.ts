import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {createComposerStateService} from '@/main/composer/composer-state';
import {fakeRuntime} from '@/main/nanocoder/fixtures/fake-project';
import {ProjectSupervisor} from '@/main/nanocoder/supervisor';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {createThreadService} from '@/main/threads/thread-service';
import type {PermissionRequestInfo, ProjectInfo} from '@/shared/ipc';

function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

async function setup(t: ExecutionContext) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-followup-')),
	);
	const projectRoot = path.join(root, 'repo');
	mkdirSync(projectRoot);
	const store = await desktopStoreFactory.open({
		databasePath: path.join(root, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	const project: ProjectInfo = {
		id: randomUUID(),
		canonicalRoot: projectRoot,
		sessionCwd: projectRoot,
		displayName: 'repo',
		trusted: true,
		defaultMode: 'normal',
		lastOpenedAt: '2026-11-28T00:00:00.000Z',
		createdAt: '2026-11-28T00:00:00.000Z',
		availability: 'available',
	};
	store.projects.save(project);
	const supervisor = new ProjectSupervisor({
		resolveRuntime: async () => ({
			ok: true,
			runtime: {
				...fakeRuntime,
				nodeVersion: process.version,
				version: '9.9.9',
				source: 'override',
			},
		}),
		clientInfo: {name: 'test', title: 'Test', version: '0.0.0'},
		homeDir: root,
		confirmTrust: async () => true,
	});
	let service!: ReturnType<typeof createThreadService>;
	const composer = createComposerStateService({
		hasThread: (projectId, threadId) =>
			store.threads.get(projectId, threadId) !== undefined,
		isThreadMutable: (projectId, threadId) => {
			const thread = store.threads.get(projectId, threadId);
			return (
				thread !== undefined &&
				thread.runState !== 'view-only' &&
				thread.archiveState !== 'archived'
			);
		},
		activeTurnId: (projectId, threadId) =>
			service.activeTurnId(projectId, threadId),
		isProjectBusy: (projectId, excludeThreadId) =>
			service.isProjectBusy(projectId, excludeThreadId),
	});
	const waitPermission = deferred<PermissionRequestInfo>();
	service = createThreadService({
		store,
		supervisor,
		onEvent: event => {
			if (event.type !== 'turn') return;
			for (const item of event.events) {
				if (item.type === 'permission') waitPermission.resolve(item.request);
			}
		},
		onTurnEndedNatural: (projectId, threadId, turnId) =>
			composer.onTurnEndedNatural(projectId, threadId, turnId),
		onTurnInterrupted: (projectId, threadId, turnId) =>
			composer.onTurnInterrupted(projectId, threadId, turnId),
	});
	t.teardown(async () => {
		await service.settlePins();
		await supervisor.close();
		composer.dispose();
		service.dispose();
		store.close();
		rmSync(root, {recursive: true, force: true});
	});
	await supervisor.ensureProcess(project);
	service.attachProject(project.id);
	const thread = await service.createThread({projectId: project.id});
	const scope = {projectId: project.id, threadId: thread.id};
	return {
		project,
		thread,
		scope,
		service,
		composer,
		supervisor,
		nextPermission: () => waitPermission.promise,
	};
}

test('natural end_turn allows one atomic auto-claim of an armed follow-up (#70)', async t => {
	const {scope, service, composer, nextPermission} = await setup(t);
	const turn = service.promptThread({...scope, text: 'first prompt'});
	const request = await Promise.race([
		nextPermission(),
		turn.then(result => {
			throw new Error(
				`turn ended before permission: ${JSON.stringify(result)}`,
			);
		}),
	]);

	t.truthy(service.activeTurnId(scope.projectId, scope.threadId));
	const queued = composer.queueFollowUp({
		...scope,
		text: 'follow-up after natural end',
	});
	t.deepEqual(queued, {
		followUp: {text: 'follow-up after natural end', status: 'armed'},
	});

	// While running, auto-claim must not release.
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: {followUp: {text: 'follow-up after natural end', status: 'armed'}},
	});

	await service.answerThreadPermission({
		...scope,
		requestId: request.id,
		optionId: 'allow',
	});
	t.deepEqual(await turn, {stopReason: 'end_turn'});

	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: true,
		text: 'follow-up after natural end',
		state: {followUp: null},
	});
	// Second claim is a no-op.
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: {followUp: null},
	});
});

test('cancelling a running turn holds the follow-up so only manual claim releases it (#70)', async t => {
	const {scope, service, composer, nextPermission} = await setup(t);
	const turn = service.promptThread({...scope, text: 'prompt to cancel'});
	await Promise.race([
		nextPermission(),
		turn.then(result => {
			throw new Error(
				`turn ended before permission: ${JSON.stringify(result)}`,
			);
		}),
	]);

	const queued = composer.queueFollowUp({
		...scope,
		text: 'held after cancel',
	});
	t.is(queued.followUp?.status, 'armed');

	await service.cancelThread(scope);
	t.deepEqual(await turn, {stopReason: 'cancelled'});

	t.deepEqual(composer.get(scope), {
		followUp: {text: 'held after cancel', status: 'held'},
	});
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: {followUp: {text: 'held after cancel', status: 'held'}},
	});
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'manual'}), {
		claimed: true,
		text: 'held after cancel',
		state: {followUp: null},
	});
});

test('a non-end_turn stop reason holds the follow-up instead of auto-claiming it (#70)', async t => {
	const {project, scope, service, composer, supervisor} = await setup(t);
	const ready = deferred<void>();
	const release = deferred<void>();
	supervisor.getConnection(project.id).prompt = async () => {
		ready.resolve();
		await release.promise;
		return {stopReason: 'max_tokens'};
	};

	const turn = service.promptThread({...scope, text: 'hits token limit'});
	await Promise.race([
		ready.promise,
		turn.then(result => {
			throw new Error(`turn ended before ready: ${JSON.stringify(result)}`);
		}),
	]);

	const queued = composer.queueFollowUp({
		...scope,
		text: 'must stay held on max_tokens',
	});
	t.is(queued.followUp?.status, 'armed');

	release.resolve();
	t.deepEqual(await turn, {stopReason: 'max_tokens'});

	t.deepEqual(composer.get(scope), {
		followUp: {text: 'must stay held on max_tokens', status: 'held'},
	});
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: {
			followUp: {text: 'must stay held on max_tokens', status: 'held'},
		},
	});
});
