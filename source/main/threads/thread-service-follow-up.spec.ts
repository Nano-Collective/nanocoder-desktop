import {randomUUID} from 'node:crypto';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {ContentBlock} from '@agentclientprotocol/sdk';
import test, {type ExecutionContext} from 'ava';
import {createComposerStateService} from '@/main/composer/composer-state';
import {createMarkdownQuoteMatcher} from '@/main/composer/markdown-text';
import {resolveAttachments} from '@/main/files/attachments';
import {FileService} from '@/main/files/file-service';
import {TurnTracker} from '@/main/git/turn-tracker';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	markPreDispatchFailure,
	NanocoderFailure,
} from '@/main/nanocoder/acp-client';
import {fakeRuntime} from '@/main/nanocoder/fixtures/fake-project';
import {ProjectSupervisor} from '@/main/nanocoder/supervisor';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {createThreadService} from '@/main/threads/thread-service';
import type {ComposerThreadState, QueuedFollowUp} from '@/shared/composer';
import type {
	PermissionRequestInfo,
	ProjectEvent,
	ProjectInfo,
} from '@/shared/ipc';

const markdownQuoteHost = {
	matches: async ({markdown, quote}: {markdown: string; quote: string}) =>
		createMarkdownQuoteMatcher(markdown).matchesAsync(quote),
	clearThread: () => {},
	clearProject: () => {},
	dispose: () => {},
};

const threadState = (
	followUp: QueuedFollowUp | null = null,
): ComposerThreadState => ({
	followUp,
	citations: [],
	stashes: [],
});

function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

async function setup(
	t: ExecutionContext,
	observe?: (event: ProjectEvent) => void,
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
		markdownQuoteHost,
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
		getAssistantMessage: (projectId, threadId, rowKey) =>
			service.getAssistantMessage(projectId, threadId, rowKey) ??
			'CITATION-SENTINEL-QUOTE-73 BOUND-CITATION-73 RETRY-SURVIVES-73',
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
	const turnEvents: Array<
		Extract<
			Parameters<
				NonNullable<Parameters<typeof createThreadService>[0]['onEvent']>
			>[0],
			{type: 'turn'}
		>
	> = [];
	service = createThreadService({
		store,
		supervisor,
		onEvent: event => {
			observe?.(event);
			if (event.type !== 'turn') return;
			turnEvents.push(event);
			for (const item of event.events) {
				if (item.type === 'permission') pushPermission(item.request);
			}
		},
		onTurnStarted: (projectId, threadId, turnId) =>
			composer.onTurnStarted(projectId, threadId, turnId),
		canConsumeFollowUpClaim: (
			projectId,
			threadId,
			claim,
			text,
			admittingTurnId,
		) =>
			composer.canConsumeClaim(
				projectId,
				threadId,
				claim,
				text,
				admittingTurnId,
			),
		getFollowUpCitations: (projectId, threadId, claim, text, admittingTurnId) =>
			composer.getFollowUpCitations(
				projectId,
				threadId,
				claim,
				text,
				admittingTurnId,
			),
		reserveFollowUpClaim: (projectId, threadId, claim, text, admittingTurnId) =>
			composer.reserveFollowUpClaim(
				projectId,
				threadId,
				claim,
				text,
				admittingTurnId,
			),
		commitFollowUpReservation: reservation =>
			composer.commitFollowUpReservation(reservation),
		releaseFollowUpReservation: reservation =>
			composer.releaseFollowUpReservation(reservation),
		resolveCitations: (projectId, threadId, citationIds) =>
			composer.resolveCitations(projectId, threadId, citationIds),
		reserveCitations: (projectId, threadId, citationIds) =>
			composer.reserveCitations(projectId, threadId, citationIds),
		commitCitationReservation: reservation =>
			composer.commitCitationReservation(reservation),
		releaseCitationReservation: reservation =>
			composer.releaseCitationReservation(reservation),
		resolveAttachments: (targetProject, attachments) =>
			resolveAttachments(
				new FileService({project: () => targetProject}),
				targetProject,
				attachments,
				false,
			),
		onTurnEndedNatural: (projectId, threadId, turnId) =>
			composer.onTurnEndedNatural(projectId, threadId, turnId),
		onTurnInterrupted: (projectId, threadId, turnId) =>
			composer.onTurnInterrupted(projectId, threadId, turnId),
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
		composer,
		supervisor,
		nextPermission,
		turnEvents,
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
	t.deepEqual(
		queued,
		threadState({text: 'follow-up after natural end', status: 'armed'}),
	);

	// While running, auto-claim must not release.
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: threadState({text: 'follow-up after natural end', status: 'armed'}),
	});

	await service.answerThreadPermission({
		...scope,
		requestId: request.id,
		optionId: 'allow',
	});
	t.deepEqual(await turn, {stopReason: 'end_turn'});

	const claim = composer.claimFollowUp({...scope, mode: 'auto'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'follow-up after natural end');
	// Claim does not delete until promptThread admits the follow-up turn.
	t.deepEqual(
		composer.get(scope),
		threadState({text: 'follow-up after natural end', status: 'armed'}),
	);
	const nextTurn = service.promptThread({
		...scope,
		text: claim.text,
		followUpClaim: {token: claim.claimToken, mode: 'auto'},
	});
	const nextReq = await Promise.race([
		nextPermission(),
		nextTurn.then(() => null),
	]);
	if (nextReq) {
		await service.answerThreadPermission({
			...scope,
			requestId: nextReq.id,
			optionId: 'allow',
		});
	}
	await nextTurn;
	t.deepEqual(composer.get(scope), threadState());
	// Reusing the old claim token is refused.
	await t.throwsAsync(
		() =>
			service.promptThread({
				...scope,
				text: claim.text,
				followUpClaim: {token: claim.claimToken, mode: 'auto'},
			}),
		{code: 'NOT_FOUND'},
	);
});

test('a failed user-event commit leaves the queued follow-up held and unsent', async t => {
	const {scope, service, store, supervisor, composer, nextPermission} =
		await setup(t);
	const turn = service.promptThread({...scope, text: 'initial prompt'});
	const permission = await nextPermission();
	composer.queueFollowUp({...scope, text: 'keep through a failed commit'});
	await service.answerThreadPermission({
		...scope,
		requestId: permission.id,
		optionId: 'allow',
	});
	await turn;

	const claim = composer.claimFollowUp({...scope, mode: 'auto'});
	if (!claim.claimed) return t.fail('The follow-up was not claimable');
	store.threadHistory.apply = () => {
		throw new Error('The user event could not be committed');
	};
	let dispatched = false;
	supervisor.prompt = async () => {
		dispatched = true;
		return {stopReason: 'end_turn'};
	};
	await t.throwsAsync(() =>
		service.promptThread({
			...scope,
			text: claim.text,
			followUpClaim: {token: claim.claimToken, mode: 'auto'},
		}),
	);
	t.false(dispatched);
	t.deepEqual(
		composer.get(scope),
		threadState({text: claim.text, status: 'held'}),
	);
});

test('switching away and back during prompt preparation invalidates an automatic claim', async t => {
	const {scope, service, supervisor, composer, nextPermission} = await setup(t);
	const turn = service.promptThread({...scope, text: 'initial prompt'});
	const permission = await nextPermission();
	composer.queueFollowUp({...scope, text: 'hold after selection changes'});
	await service.answerThreadPermission({
		...scope,
		requestId: permission.id,
		optionId: 'allow',
	});
	await turn;
	const claim = composer.claimFollowUp({...scope, mode: 'auto'});
	if (!claim.claimed) return t.fail('The follow-up was not claimable');

	const reached = deferred<void>();
	const release = deferred<void>();
	const ensure = supervisor.ensureProcess.bind(supervisor);
	supervisor.ensureProcess = async project => {
		reached.resolve();
		await release.promise;
		return ensure(project);
	};
	let dispatched = false;
	supervisor.prompt = async () => {
		dispatched = true;
		return {stopReason: 'end_turn'};
	};
	const sending = t.throwsAsync(
		() =>
			service.promptThread({
				...scope,
				text: claim.text,
				followUpClaim: {token: claim.claimToken, mode: 'auto'},
			}),
		{code: 'NOT_FOUND'},
	);
	try {
		await Promise.race([
			reached.promise,
			sending.then(() => {
				throw new Error(
					'The claim was refused before the test reached preparation',
				);
			}),
		]);
		await service.createThread({projectId: scope.projectId});
		await service.openThread(scope);
	} finally {
		release.resolve();
	}
	await sending;
	t.false(dispatched);
	t.deepEqual(
		composer.get(scope),
		threadState({text: claim.text, status: 'held'}),
	);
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

	t.deepEqual(
		composer.get(scope),
		threadState({text: 'held after cancel', status: 'held'}),
	);
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: threadState({text: 'held after cancel', status: 'held'}),
	});
	const claim = composer.claimFollowUp({...scope, mode: 'manual'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'held after cancel');
	// Sending a manual claim consumes it at prompt admission.
	const manualTurn = service.promptThread({
		...scope,
		text: claim.text,
		followUpClaim: {token: claim.claimToken, mode: 'manual'},
	});
	const manualReq = await Promise.race([
		nextPermission(),
		manualTurn.then(() => null),
	]);
	if (manualReq) {
		await service.answerThreadPermission({
			...scope,
			requestId: manualReq.id,
			optionId: 'allow',
		});
	}
	await manualTurn;
	t.deepEqual(composer.get(scope), threadState());
});

test('starting a regular turn holds an unclaimed armed follow-up from an earlier turn (#70)', async t => {
	const {project, scope, service, composer, supervisor} = await setup(t);
	const ready = deferred<void>();
	const release = deferred<void>();
	let call = 0;
	supervisor.getConnection(project.id).prompt = async () => {
		call++;
		if (call === 1) {
			ready.resolve();
			await release.promise;
		}
		return {stopReason: 'end_turn'};
	};

	const firstTurn = service.promptThread({...scope, text: 'turn one'});
	await ready.promise;
	composer.queueFollowUp({...scope, text: 'stale follow-up from turn one'});
	release.resolve();
	t.deepEqual(await firstTurn, {stopReason: 'end_turn'});
	t.is(composer.get(scope).followUp?.status, 'armed');

	// User starts a regular prompt instead of sending the armed follow-up.
	t.deepEqual(
		await service.promptThread({...scope, text: 'fresh prompt turn two'}),
		{stopReason: 'end_turn'},
	);
	t.deepEqual(
		composer.get(scope),
		threadState({text: 'stale follow-up from turn one', status: 'held'}),
	);
	t.false(composer.claimFollowUp({...scope, mode: 'auto'}).claimed);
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

	t.deepEqual(
		composer.get(scope),
		threadState({text: 'must stay held on max_tokens', status: 'held'}),
	);
	t.deepEqual(composer.claimFollowUp({...scope, mode: 'auto'}), {
		claimed: false,
		state: threadState({text: 'must stay held on max_tokens', status: 'held'}),
	});
});

test('attached citations ride once with a prompt, stay out of SQLite, and refuse replay or forgery (#73)', async t => {
	const {root, project, scope, service, composer, supervisor} = await setup(t);
	const received: Array<{text: string; blocks?: ContentBlock[]}> = [];
	supervisor.getConnection(project.id).prompt = async (
		_sessionId,
		text,
		blocks,
	) => {
		received.push({text, blocks});
		return {stopReason: 'end_turn'};
	};

	const sentinelQuote = 'CITATION-SENTINEL-QUOTE-73';
	const sentinelComment = 'CITATION-SENTINEL-COMMENT-73';
	const added = await composer.addCitation({
		...scope,
		rowKey: 'assistant:0',
		quote: sentinelQuote,
		comment: sentinelComment,
	});
	t.is(added.citations.length, 1);
	const citation = added.citations[0];

	// Unknown citation id is refused before dispatch.
	await t.throwsAsync(
		() =>
			service.promptThread({
				...scope,
				text: 'forged attempt',
				citationIds: ['00000000-0000-4000-8000-000000000999'],
			}),
		{code: 'NOT_FOUND'},
	);
	t.is(received.length, 0);
	t.is(composer.get(scope).citations.length, 1);

	// Valid citation resolves from main, emits consumedCitationIds on admission,
	// dispatches once and is consumed atomically.
	const result = await service.promptThread({
		...scope,
		text: 'explain this passage',
		citationIds: [citation.id],
	});
	t.deepEqual(result, {stopReason: 'end_turn'});
	t.is(received.length, 1);
	t.deepEqual(received[0].blocks, [
		{
			type: 'text',
			text: `Cited assistant passage:\n> ${sentinelQuote}\nComment: ${sentinelComment}`,
		},
	]);
	t.deepEqual(composer.get(scope).citations, []);
	const snapshot = await service.getThreadSnapshot(scope);
	const userEvent = snapshot.events.find(event => event.type === 'user');
	t.deepEqual(
		userEvent?.type === 'user' ? userEvent.consumedCitationIds : undefined,
		[citation.id],
	);

	// Reusing the consumed citation is refused.
	await t.throwsAsync(
		() =>
			service.promptThread({
				...scope,
				text: 'second send',
				citationIds: [citation.id],
			}),
		{code: 'NOT_FOUND'},
	);

	// Neither citation quote nor comment ever enters SQLite.
	const dbBytes = readFileSync(path.join(root, 'desktop.sqlite'));
	t.false(dbBytes.includes(Buffer.from(sentinelQuote)));
	t.false(dbBytes.includes(Buffer.from(sentinelComment)));
});

test('#73 queued follow-up carries bound citations on release and consumes them together', async t => {
	const {root, scope, service, supervisor, composer} = await setup(t);
	const received: Array<{text: string; blocks?: ContentBlock[]}> = [];
	const firstReady = deferred<void>();
	const releaseFirst = deferred<void>();
	let callIndex = 0;
	supervisor.prompt = async (_projectId, _sessionId, text, blocks) => {
		received.push({text, blocks});
		callIndex++;
		if (callIndex === 1) {
			firstReady.resolve();
			await releaseFirst.promise;
		}
		return {stopReason: 'end_turn'};
	};

	const firstTurn = service.promptThread({...scope, text: 'first turn'});
	await firstReady.promise;

	await composer.addCitation({
		...scope,
		rowKey: 'assistant:0',
		quote: 'BOUND-CITATION-73',
		comment: 'bound note',
	});
	const queued = composer.queueFollowUp({
		...scope,
		text: 'follow-up with citation',
	});
	t.deepEqual(queued.citations, []);
	t.is(queued.followUp?.citationCount, 1);

	releaseFirst.resolve();
	await firstTurn;

	const claimed = composer.claimFollowUp({...scope, mode: 'auto'});
	t.true(claimed.claimed);
	if (!claimed.claimed) return;
	const secondResult = await service.promptThread({
		...scope,
		text: claimed.text,
		followUpClaim: {token: claimed.claimToken, mode: 'auto'},
	});
	t.deepEqual(secondResult, {stopReason: 'end_turn'});
	t.is(received.length, 2);
	t.deepEqual(received[1].blocks, [
		{
			type: 'text',
			text: 'Cited assistant passage:\n> BOUND-CITATION-73\nComment: bound note',
		},
	]);
	t.deepEqual(composer.get(scope), {
		followUp: null,
		citations: [],
		stashes: [],
	});
	const dbBytes = readFileSync(path.join(root, 'desktop.sqlite'));
	t.false(dbBytes.includes(Buffer.from('BOUND-CITATION-73')));
});

test('#73 pre-dispatch prompt failure releases the citation reservation for retry', async t => {
	const {scope, service, store, supervisor, composer, turnEvents} =
		await setup(t);
	const received: Array<{text: string; blocks?: ContentBlock[]}> = [];
	let failOnce = true;
	supervisor.prompt = async (_projectId, _sessionId, text, blocks) => {
		if (failOnce) {
			failOnce = false;
			throw markPreDispatchFailure(
				new NanocoderFailure(
					'AGENT_UNAVAILABLE',
					'Nanocoder closed before dispatch',
				),
			);
		}
		received.push({text, blocks});
		return {stopReason: 'end_turn'};
	};

	const added = await composer.addCitation({
		...scope,
		rowKey: 'assistant:0',
		quote: 'RETRY-SURVIVES-73',
	});
	const [citation] = added.citations;

	const rejected = await t.throwsAsync(
		() =>
			service.promptThread({
				...scope,
				text: 'first attempt',
				citationIds: [citation.id],
			}),
		{code: 'AGENT_UNAVAILABLE'},
	);
	t.true((rejected as {preDispatch?: boolean} | undefined)?.preDispatch);
	t.is(received.length, 0);
	// Citation is still attached and ready for retry.
	t.deepEqual(composer.get(scope).citations, [citation]);
	// Unsent prompt is rolled back from snapshot, SQLite turn identities, and marked preDispatch on the terminal turn event.
	const snapshotAfterFailure = await service.getThreadSnapshot(scope);
	t.false(
		snapshotAfterFailure.events.some(
			event => event.type === 'user' && event.text === 'first attempt',
		),
	);
	const sessionIdAfterFailure = store.threads.get(
		scope.projectId,
		scope.threadId,
	)?.nanocoderSessionId;
	t.truthy(sessionIdAfterFailure);
	if (sessionIdAfterFailure) {
		const historyAfterFailure = store.threadHistory.read({
			...scope,
			sessionId: sessionIdAfterFailure,
		});
		t.deepEqual(historyAfterFailure?.turns ?? [], []);
	}
	const preDispatchTerminal = turnEvents.find(
		event => event.result && !event.result.ok,
	);
	t.true(preDispatchTerminal?.preDispatch);

	const retry = await service.promptThread({
		...scope,
		text: 'retry attempt',
		citationIds: [citation.id],
	});
	t.deepEqual(retry, {stopReason: 'end_turn'});
	t.is(received.length, 1);
	t.deepEqual(received[0].blocks, [
		{type: 'text', text: 'Cited assistant passage:\n> RETRY-SURVIVES-73'},
	]);
	t.deepEqual(composer.get(scope).citations, []);
	if (sessionIdAfterFailure) {
		const historyAfterRetry = store.threadHistory.read({
			...scope,
			sessionId: sessionIdAfterFailure,
		});
		t.is(historyAfterRetry?.turns.length, 1);
		t.is(historyAfterRetry?.turns[0]?.ordinal, 0);
	}
});

test('#73 live history write failure before dispatch releases the direct citation reservation', async t => {
	const {scope, service, store, supervisor, composer, turnEvents} =
		await setup(t);
	const received: Array<{text: string; blocks?: ContentBlock[]}> = [];
	supervisor.prompt = async (_projectId, _sessionId, text, blocks) => {
		received.push({text, blocks});
		return {stopReason: 'end_turn'};
	};

	const added = await composer.addCitation({
		...scope,
		rowKey: 'assistant:0',
		quote: 'RETRY-SURVIVES-73',
	});
	const [citation] = added.citations;

	const originalApply = store.threadHistory.apply.bind(store.threadHistory);
	let failApplyOnce = true;
	store.threadHistory.apply = (historyScope, patch) => {
		if (failApplyOnce) {
			failApplyOnce = false;
			throw new Error('simulated sqlite write failure');
		}
		return originalApply(historyScope, patch);
	};

	await t.throwsAsync(() =>
		service.promptThread({
			...scope,
			text: 'fails during append',
			citationIds: [citation.id],
		}),
	);
	t.is(received.length, 0);
	t.deepEqual(composer.get(scope).citations, [citation]);
	const preDispatchTerminal = turnEvents.find(
		event => event.result && !event.result.ok,
	);
	t.true(preDispatchTerminal?.preDispatch);
	const snapshotAfterFailure = await service.getThreadSnapshot(scope);
	t.false(
		snapshotAfterFailure.events.some(
			event => event.type === 'user' && event.text === 'fails during append',
		),
	);

	const retry = await service.promptThread({
		...scope,
		text: 'succeeds on retry',
		citationIds: [citation.id],
	});
	t.deepEqual(retry, {stopReason: 'end_turn'});
	t.is(received.length, 1);
	t.deepEqual(received[0].blocks, [
		{type: 'text', text: 'Cited assistant passage:\n> RETRY-SURVIVES-73'},
	]);
	t.deepEqual(composer.get(scope).citations, []);
});

test('#73 pre-dispatch failure releases a queued follow-up and its bound citations back to held', async t => {
	const {scope, service, supervisor, composer} = await setup(t);
	const received: Array<{text: string; blocks?: ContentBlock[]}> = [];
	const firstReady = deferred<void>();
	const releaseFirst = deferred<void>();
	let callIndex = 0;
	supervisor.prompt = async (_projectId, _sessionId, text, blocks) => {
		callIndex++;
		if (callIndex === 1) {
			received.push({text, blocks});
			firstReady.resolve();
			await releaseFirst.promise;
			return {stopReason: 'end_turn'};
		}
		if (callIndex === 2) {
			throw markPreDispatchFailure(
				new NanocoderFailure(
					'AGENT_UNAVAILABLE',
					'Nanocoder refused prompt before dispatch',
				),
			);
		}
		received.push({text, blocks});
		return {stopReason: 'end_turn'};
	};

	const firstTurn = service.promptThread({...scope, text: 'first turn'});
	await firstReady.promise;

	await composer.addCitation({
		...scope,
		rowKey: 'assistant:0',
		quote: 'BOUND-CITATION-73',
		comment: 'survives pre-dispatch failure',
	});
	composer.queueFollowUp({
		...scope,
		text: 'queued follow-up survives',
	});

	releaseFirst.resolve();
	await firstTurn;

	const autoClaim = composer.claimFollowUp({...scope, mode: 'auto'});
	t.true(autoClaim.claimed);
	if (!autoClaim.claimed) return;

	await t.throwsAsync(
		() =>
			service.promptThread({
				...scope,
				text: autoClaim.text,
				followUpClaim: {token: autoClaim.claimToken, mode: 'auto'},
			}),
		{code: 'AGENT_UNAVAILABLE'},
	);
	t.is(received.length, 1);
	// Queued follow-up and its bound citation remain held for manual retry.
	t.deepEqual(composer.get(scope).followUp, {
		text: 'queued follow-up survives',
		status: 'held',
		citationCount: 1,
	});

	const manualClaim = composer.claimFollowUp({...scope, mode: 'manual'});
	t.true(manualClaim.claimed);
	if (!manualClaim.claimed) return;
	const retried = await service.promptThread({
		...scope,
		text: manualClaim.text,
		followUpClaim: {token: manualClaim.claimToken, mode: 'manual'},
	});
	t.deepEqual(retried, {stopReason: 'end_turn'});
	t.is(received.length, 2);
	t.deepEqual(received[1].blocks, [
		{
			type: 'text',
			text: 'Cited assistant passage:\n> BOUND-CITATION-73\nComment: survives pre-dispatch failure',
		},
	]);
	t.deepEqual(composer.get(scope), {
		followUp: null,
		citations: [],
		stashes: [],
	});
});

test('#73 queueing a follow-up while prompt preparation awaits ensureProcess does not steal the prompt citations', async t => {
	const {scope, service, supervisor, composer} = await setup(t);
	const received: Array<{text: string; blocks?: ContentBlock[]}> = [];
	const ensureStarted = deferred<void>();
	const releaseEnsure = deferred<void>();
	const baseEnsureProcess = supervisor.ensureProcess.bind(supervisor);
	let pauseOnce = true;
	supervisor.ensureProcess = async project => {
		if (pauseOnce) {
			pauseOnce = false;
			ensureStarted.resolve();
			await releaseEnsure.promise;
		}
		return baseEnsureProcess(project);
	};
	supervisor.prompt = async (_projectId, _sessionId, text, blocks) => {
		received.push({text, blocks});
		return {stopReason: 'end_turn'};
	};

	const added = await composer.addCitation({
		...scope,
		rowKey: 'assistant:0',
		quote: 'BOUND-CITATION-73',
		comment: 'belongs to first prompt',
	});
	const [citation] = added.citations;

	// Start the first prompt with its citation and pause inside ensureProcess.
	const firstPrompt = service.promptThread({
		...scope,
		text: 'first prompt with citation',
		citationIds: [citation.id],
	});
	await ensureStarted.promise;

	// Queueing a follow-up while ensureProcess is paused must not steal the reserved citation.
	const queued = composer.queueFollowUp({
		...scope,
		text: 'queued during preparation',
	});
	t.is(queued.followUp?.status, 'armed');
	t.is(queued.followUp?.citationCount, undefined);
	t.deepEqual(queued.citations, []);

	// Resume ensureProcess: first prompt succeeds with its citation intact, and follow-up has none.
	releaseEnsure.resolve();
	const firstResult = await firstPrompt;
	t.deepEqual(firstResult, {stopReason: 'end_turn'});
	t.is(received.length, 1);
	t.is(received[0].text, 'first prompt with citation');
	t.deepEqual(received[0].blocks, [
		{
			type: 'text',
			text: 'Cited assistant passage:\n> BOUND-CITATION-73\nComment: belongs to first prompt',
		},
	]);

	const claimed = composer.claimFollowUp({...scope, mode: 'auto'});
	t.true(claimed.claimed);
	if (!claimed.claimed) return;
	const followUpResult = await service.promptThread({
		...scope,
		text: claimed.text,
		followUpClaim: {token: claimed.claimToken, mode: 'auto'},
	});
	t.deepEqual(followUpResult, {stopReason: 'end_turn'});
	t.is(received.length, 2);
	t.is(received[1].text, 'queued during preparation');
	t.is(received[1].blocks, undefined);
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

test('a failed user-event notification rolls back the queued prompt echo and identity', async t => {
	let failedNotification = false;
	const {scope, service, store, supervisor, composer} = await setup(
		t,
		event => {
			if (
				failedNotification ||
				event.type !== 'turn' ||
				!event.events.some(item => item.type === 'user')
			)
				return;
			failedNotification = true;
			throw new Error('The event listener could not publish the user row');
		},
	);
	const text = 'keep after publication fails';
	composer.queueFollowUp({...scope, text});
	const claim = composer.claimFollowUp({...scope, mode: 'manual'});
	if (!claim.claimed) return t.fail('Expected a manual claim');
	let attempted = false;
	supervisor.prompt = async () => {
		attempted = true;
		return {stopReason: 'end_turn'};
	};

	const before = await service.getThreadSnapshot(scope);
	await t.throwsAsync(
		service.promptThread({
			...scope,
			text,
			followUpClaim: {token: claim.claimToken, mode: 'manual'},
		}),
		{code: 'AGENT_UNAVAILABLE'},
	);
	t.true(failedNotification);
	t.false(attempted);
	t.deepEqual(composer.get(scope).followUp, {text, status: 'held'});
	t.deepEqual((await service.getThreadSnapshot(scope)).events, before.events);
	const sessionId = store.threads.get(
		scope.projectId,
		scope.threadId,
	)?.nanocoderSessionId;
	if (!sessionId) return t.fail('Expected a saved session');
	t.deepEqual(store.threadHistory.read({...scope, sessionId})?.turns, []);
});

test('a failed history write reports pre-dispatch refusal and preserves the previous Git review', async t => {
	const tracker = new TurnTracker({
		head: async () => null,
		commits: async () => [],
		relative: (_project, filename) => filename,
		changed() {},
	});
	const {scope, service, store, supervisor, composer} = await setup(t, event =>
		tracker.observe(event),
	);
	const {projectId, threadId} = scope;
	await tracker.begin(projectId, threadId);
	tracker.observe({
		type: 'turn',
		...scope,
		sequence: 1,
		events: [
			{
				type: 'tool',
				id: 'edit',
				title: 'edited',
				status: 'completed',
				toolKind: 'edit',
				details: {locations: [{path: 'kept.ts'}]},
			},
		],
	});
	await tracker.end(projectId, threadId, true);
	const previous = tracker.latest(projectId);
	t.deepEqual(previous?.touched, ['kept.ts']);

	const text = 'unsent';
	composer.queueFollowUp({...scope, text});
	const claim = composer.claimFollowUp({...scope, mode: 'manual'});
	if (!claim.claimed) return t.fail('Expected a manual claim');
	store.threadHistory.apply = () => {
		throw new Error('History could not be written');
	};
	supervisor.prompt = async () => {
		t.fail('The prompt must not dispatch');
		return {stopReason: 'end_turn'};
	};
	await tracker.begin(projectId, threadId);
	const refusal = await t.throwsAsync(
		service.promptThread({
			...scope,
			text,
			followUpClaim: {token: claim.claimToken, mode: 'manual'},
		}),
	);
	await tracker.end(
		projectId,
		threadId,
		false,
		refusal instanceof IpcFailure && refusal.preDispatch,
	);
	t.deepEqual(tracker.latest(projectId), previous);
});
