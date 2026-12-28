import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {createComposerStateService} from '@/main/composer/composer-state';
import {
	markPreDispatchFailure,
	NanocoderFailure,
} from '@/main/nanocoder/acp-client';
import {fakeRuntime} from '@/main/nanocoder/fixtures/fake-project';
import {launchNanocoder} from '@/main/nanocoder/launch';
import {connectProject} from '@/main/nanocoder/open-project';
import {ProjectSupervisor} from '@/main/nanocoder/supervisor';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {createThreadService} from '@/main/threads/thread-service';
import type {
	PermissionRequestInfo,
	ProjectEvent,
	ProjectInfo,
} from '@/shared/ipc';

async function setup(
	t: ExecutionContext,
	observe?: (event: ProjectEvent) => void,
	launch?: typeof launchNanocoder,
) {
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
		scope: 'project',
	};
	store.projects.save(project);
	const supervisor = new ProjectSupervisor({
		env: {...process.env, NANOCODER_TEST_SCOPED_SESSIONS: '1'},
		connect: launch && (options => connectProject({...options, launch})),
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
	const queuedPermissions: PermissionRequestInfo[] = [];
	const waiters: Array<(request: PermissionRequestInfo) => void> = [];
	const pushPermission = (request: PermissionRequestInfo) => {
		const waiter = waiters.shift();
		if (waiter) waiter(request);
		else queuedPermissions.push(request);
	};
	const nextPermission = () => {
		const ready = queuedPermissions.shift();
		if (ready) return Promise.resolve(ready);
		return new Promise<PermissionRequestInfo>(resolve => {
			waiters.push(resolve);
		});
	};
	service = createThreadService({
		store,
		supervisor,
		onEvent: event => {
			observe?.(event);
			if (event.type !== 'turn') return;
			for (const item of event.events) {
				if (item.type === 'permission') pushPermission(item.request);
			}
		},
		composer,
		onThreadSelected: (projectId, threadId) =>
			composer.holdOtherThreads(projectId, threadId),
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
		root,
		project,
		thread,
		scope,
		service,
		store,
		composer: {
			...composer,
			queueFollowUp(request: typeof scope & {text: string}) {
				return composer.queueFollowUp({
					...request,
					turnId:
						service.activeTurnId(request.projectId, request.threadId) ??
						randomUUID(),
				});
			},
		},
		supervisor,
		nextPermission,
	};
}

test('CHAT-17 a side chat can run and consume its own queue without changing the main selection or queue', async t => {
	const {scope, service, composer, store, nextPermission} = await setup(t);
	const turn = service.promptThread({...scope, text: 'main turn'});
	await nextPermission();
	composer.queueFollowUp({...scope, text: 'main follow-up'});
	const {projectId} = scope;
	const child = await service.createThread({projectId, sideChat: true});
	const side = {projectId, threadId: child.id};
	t.is(store.getUiState().activeThreadId, scope.threadId);
	const concurrent = service.promptThread({...side, text: 'side turn'});
	const request = await nextPermission();
	composer.queueFollowUp({...side, text: 'side follow-up'});
	await service.answerThreadPermission({
		...side,
		requestId: request.id,
		optionId: 'allow',
	});
	t.is((await concurrent).stopReason, 'end_turn');
	const claim = composer.claimFollowUp({...side, mode: 'auto'});
	if (!claim.claimed) return t.fail('Expected the side follow-up to be ready');
	const followUp = service.promptThread({
		...side,
		text: claim.text,
		followUpClaim: {token: claim.claimToken, mode: 'auto'},
	});
	const next = await nextPermission();
	await service.answerThreadPermission({
		...side,
		requestId: next.id,
		optionId: 'allow',
	});
	t.is((await followUp).stopReason, 'end_turn');
	t.is(composer.get(side).followUp, null);
	t.deepEqual(composer.get(scope).followUp, {
		text: 'main follow-up',
		status: 'armed',
	});
	await service.cancelThread(scope);
	t.is((await turn).stopReason, 'cancelled');
	t.is(composer.get(scope).followUp?.status, 'held');
});

test('thread lists flag held work without exposing queue or stash contents (CHAT-03)', async t => {
	const {scope, service, composer} = await setup(t);
	const list = () =>
		service.listThreads({projectId: scope.projectId, archiveState: 'active'});
	const [initial] = await list();
	t.falsy(initial?.hasUnsentWork);
	const withHeldWork = [{...initial, hasUnsentWork: true}];

	composer.queueFollowUp({...scope, text: 'private follow-up'});
	t.deepEqual(await list(), withHeldWork);
	composer.clearFollowUp(scope);
	t.deepEqual(await list(), [initial]);

	composer.stashDraft({...scope, text: 'private stash'});
	t.deepEqual(await list(), withHeldWork);
});

test('a queued follow-up rejected before dispatch remains held and leaves no user echo (#70)', async t => {
	const {scope, service, store, supervisor, composer} = await setup(t);
	const text = 'follow-up survives pre-dispatch refusal';
	composer.queueFollowUp({...scope, text});
	const claim = composer.claimFollowUp({...scope, mode: 'manual'});
	if (!claim.claimed) return t.fail('Expected a manual claim');
	const request = {
		...scope,
		text,
		followUpClaim: {token: claim.claimToken, mode: 'manual' as const},
	};

	supervisor.prompt = async () => {
		throw markPreDispatchFailure(
			new NanocoderFailure('AGENT_UNAVAILABLE', 'Refused before dispatch'),
		);
	};
	await t.throwsAsync(service.promptThread(request), {
		code: 'AGENT_UNAVAILABLE',
	});
	t.deepEqual(composer.get(scope).followUp, {text, status: 'held'});
	t.false(
		(await service.getThreadSnapshot(scope)).events.some(
			event => event.type === 'user' && event.text === text,
		),
	);
	const sessionId = store.threads.get(
		scope.projectId,
		scope.threadId,
	)?.nanocoderSessionId;
	if (!sessionId) return t.fail('Expected a saved session');
	t.deepEqual(store.threadHistory.read({...scope, sessionId})?.turns, []);

	let dispatchedText: string | undefined;
	supervisor.prompt = async (_projectId, _sessionId, prompt) => {
		dispatchedText = prompt;
		return {stopReason: 'end_turn'};
	};
	const retry = composer.claimFollowUp({...scope, mode: 'manual'});
	if (!retry.claimed) return t.fail('Expected a retry claim');
	await service.promptThread({
		...request,
		followUpClaim: {token: retry.claimToken, mode: 'manual'},
	});
	t.is(dispatchedText, text);
	t.is(composer.get(scope).followUp, null);
});
