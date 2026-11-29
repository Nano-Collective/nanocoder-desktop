import test from 'ava';
import {
	type ComposerStatusInput,
	composerStatusCopy,
	createFollowUpController,
	type FollowUpBridge,
	type FollowUpScope,
	type FollowUpTrigger,
	type FollowUpViewState,
	type QueuedFollowUpStatus,
} from '@/renderer/composer-queue';
import {
	type ClaimFollowUpResult,
	type ClaimStashResult,
	type ComposerThreadState,
	type DraftStash,
	type PassageCitation,
	type QueuedFollowUp,
} from '@/shared/composer';
import {type IpcResult, MAX_PROMPT_LENGTH} from '@/shared/ipc';

const idle: ComposerStatusInput = {
	running: false,
	waitingForDecision: false,
	hasQueued: false,
	queuedStatus: null,
	sendReason: null,
	editable: true,
	draftOverLimit: false,
};

const copy = (patch: Partial<ComposerStatusInput> = {}) =>
	composerStatusCopy({...idle, ...patch});

test('an idle thread asks for the next message', t => {
	t.deepEqual(copy(), {
		placeholder: 'ask anything…',
		hint: 'ready for your next message',
	});
});

test('a running thread queues a follow-up on enter', t => {
	t.deepEqual(copy({running: true}), {
		placeholder: 'queue a follow-up…',
		hint: 'turn in progress · enter queues a follow-up',
	});
});

test('a running thread that cannot take input keeps the plain placeholder', t => {
	const result = copy({running: true, editable: false});
	t.is(result.placeholder, 'ask anything…');
	t.is(result.hint, 'this thread cannot accept input');
});

test('waiting for a decision while running says a follow-up can be queued or stays held', t => {
	t.is(
		copy({running: true, waitingForDecision: true}).hint,
		'waiting for your decision · enter queues a follow-up',
	);
	t.is(
		copy({
			running: true,
			waitingForDecision: true,
			hasQueued: true,
			queuedStatus: 'armed',
		}).hint,
		'waiting for your decision · follow-up queued for when this turn finishes',
	);
	t.is(
		copy({
			running: true,
			waitingForDecision: true,
			hasQueued: true,
			queuedStatus: 'held',
		}).hint,
		'waiting for your decision · follow-up held for manual send',
	);
});

test('an armed follow-up says it runs when the turn finishes', t => {
	t.is(
		copy({running: true, hasQueued: true, queuedStatus: 'armed'}).hint,
		'turn in progress · follow-up queued for when this turn finishes',
	);
});

test('a held follow-up waits for a manual send', t => {
	t.is(
		copy({running: true, hasQueued: true, queuedStatus: 'held'}).hint,
		'turn in progress · follow-up held for manual send',
	);
	t.is(
		copy({hasQueued: true, queuedStatus: 'held'}).hint,
		'follow-up held · review and send when ready',
	);
});

test('a reason from the caller replaces the queue hint', t => {
	t.is(
		copy({running: true, sendReason: 'another thread is running'}).hint,
		'another thread is running',
	);
});

test('a draft over the limit names the limit', t => {
	const limit = MAX_PROMPT_LENGTH.toLocaleString('en-US');
	t.is(
		copy({draftOverLimit: true}).hint,
		`message is over ${limit} characters · shorten it to send`,
	);
});

test('copy never says the draft is not queued and never uses an em dash', t => {
	const statuses: Array<QueuedFollowUpStatus | null> = ['armed', 'held', null];
	const reasons: Array<string | null> = [null, 'another thread is running'];
	for (const running of [false, true]) {
		for (const waitingForDecision of [false, true]) {
			for (const hasQueued of [false, true]) {
				for (const queuedStatus of statuses) {
					for (const sendReason of reasons) {
						for (const editable of [false, true]) {
							for (const draftOverLimit of [false, true]) {
								const result = copy({
									running,
									waitingForDecision,
									hasQueued,
									queuedStatus,
									sendReason,
									editable,
									draftOverLimit,
								});
								for (const line of [result.placeholder, result.hint]) {
									t.true(line.length > 0);
									t.false(line.includes('draft is not queued'));
									t.false(line.includes('\u2014'));
								}
							}
						}
					}
				}
			}
		}
	}
});

type Answer<T> = (result: IpcResult<T>) => void;

interface Waiting<Input, Result> {
	input: Input;
	answer: Answer<Result>;
	fail(reason: unknown): void;
}

function fakeBridge() {
	const waiting = {
		get: [] as Array<Waiting<FollowUpScope, ComposerThreadState>>,
		queueFollowUp: [] as Array<
			Waiting<FollowUpScope & {text: string}, ComposerThreadState>
		>,
		clearFollowUp: [] as Array<Waiting<FollowUpScope, ComposerThreadState>>,
		holdFollowUp: [] as Array<Waiting<FollowUpScope, ComposerThreadState>>,
		claimFollowUp: [] as Array<
			Waiting<FollowUpScope & {mode: FollowUpTrigger}, ClaimFollowUpResult>
		>,
		addCitation: [] as Array<
			Waiting<
				FollowUpScope & {rowKey: string; quote: string; comment?: string},
				ComposerThreadState
			>
		>,
		removeCitation: [] as Array<
			Waiting<FollowUpScope & {citationId: string}, ComposerThreadState>
		>,
		stashDraft: [] as Array<
			Waiting<FollowUpScope & {text: string}, ComposerThreadState>
		>,
		claimStash: [] as Array<
			Waiting<FollowUpScope & {stashId?: string}, ClaimStashResult>
		>,
		consumeStash: [] as Array<
			Waiting<
				FollowUpScope & {stashId: string; claimToken: string},
				ComposerThreadState
			>
		>,
	};
	const hold = <Input, Result>(
		queue: Array<Waiting<Input, Result>>,
		input: Input,
	) =>
		new Promise<IpcResult<Result>>((answer, fail) => {
			queue.push({input, answer, fail});
		});
	const bridge: FollowUpBridge = {
		get: input => hold(waiting.get, input),
		queueFollowUp: input => hold(waiting.queueFollowUp, input),
		clearFollowUp: input => hold(waiting.clearFollowUp, input),
		holdFollowUp: input => hold(waiting.holdFollowUp, input),
		claimFollowUp: input => hold(waiting.claimFollowUp, input),
		addCitation: input => hold(waiting.addCitation, input),
		removeCitation: input => hold(waiting.removeCitation, input),
		stashDraft: input => hold(waiting.stashDraft, input),
		claimStash: input => hold(waiting.claimStash, input),
		consumeStash: input => hold(waiting.consumeStash, input),
	};
	return {bridge, waiting};
}

function next<T>(queue: T[]): T {
	const item = queue.shift();
	if (item === undefined) throw new Error('no bridge call is waiting');
	return item;
}

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const refused = <T>(message: string): IpcResult<T> => ({
	ok: false,
	error: {code: 'UNAVAILABLE', message, retryable: true},
});
const followUp = (
	text: string,
	status: QueuedFollowUpStatus = 'held',
): QueuedFollowUp => ({text, status});
const composerState = (
	value: QueuedFollowUp | null,
	citations: PassageCitation[] = [],
	stashes: DraftStash[] = [],
): ComposerThreadState => ({
	followUp: value,
	citations,
	stashes,
});
const threadState = (value: QueuedFollowUp | null) => ok(composerState(value));
const claimed = (
	text: string,
	value: QueuedFollowUp | null = null,
	claimToken = 'claim-token-1',
): IpcResult<ClaimFollowUpResult> =>
	ok<ClaimFollowUpResult>({
		claimed: true,
		text,
		claimToken,
		state: composerState(value),
	});
const unclaimed = (
	value: QueuedFollowUp | null,
): IpcResult<ClaimFollowUpResult> =>
	ok<ClaimFollowUpResult>({claimed: false, state: composerState(value)});

function fixture() {
	const {bridge, waiting} = fakeBridge();
	const views: FollowUpViewState[] = [];
	const controller = createFollowUpController({
		bridge,
		onChange: view => views.push(view),
	});
	return {controller, waiting, views};
}

async function openThread(
	controller: ReturnType<typeof createFollowUpController>,
	waiting: ReturnType<typeof fakeBridge>['waiting'],
	threadId: string,
	value: QueuedFollowUp | null,
) {
	const opening = controller.select('project', threadId);
	next(waiting.get).answer(threadState(value));
	await opening;
}

test('selecting a thread loads its queued follow-up', async t => {
	const {controller, waiting} = fixture();
	const loading = controller.select('project', 'thread');
	t.deepEqual(waiting.get[0].input, {projectId: 'project', threadId: 'thread'});
	t.false(controller.getState().loaded);
	next(waiting.get).answer(threadState(followUp('check the logs', 'armed')));
	await loading;
	t.deepEqual(controller.getState(), {
		projectId: 'project',
		threadId: 'thread',
		loaded: true,
		followUp: followUp('check the logs', 'armed'),
		citations: [],
		stashes: [],
		pending: false,
		citationPending: false,
		stashPending: false,
		draftPending: false,
		claiming: null,
		error: null,
	});
});

test('refresh replaces the view with what the bridge reports', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', null);
	const refreshing = controller.refresh();
	next(waiting.get).answer(threadState(followUp('queued elsewhere', 'armed')));
	await refreshing;
	t.deepEqual(
		controller.getState().followUp,
		followUp('queued elsewhere', 'armed'),
	);
});

test('without a selected thread the controller makes no calls', async t => {
	const {controller, waiting} = fixture();
	await controller.select(null, null);
	await controller.refresh();
	t.false(await controller.queue('a message'));
	t.false(await controller.clear());
	t.deepEqual(await controller.claimAuto(), {status: 'unavailable'});
	t.is(waiting.get.length, 0);
	t.is(waiting.queueFollowUp.length, 0);
	t.is(waiting.clearFollowUp.length, 0);
	t.is(waiting.claimFollowUp.length, 0);
});

test('selecting the thread already in view does not reload it', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', null);
	await controller.select('project', 'thread');
	t.is(waiting.get.length, 0);
});

test('queuing stores the follow-up for the selected thread', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', null);
	const queued = controller.queue('check the logs');
	t.true(controller.getState().pending);
	t.deepEqual(waiting.queueFollowUp[0].input, {
		projectId: 'project',
		threadId: 'thread',
		text: 'check the logs',
	});
	next(waiting.queueFollowUp).answer(threadState(followUp('check the logs')));
	t.true(await queued);
	t.deepEqual(controller.getState().followUp, followUp('check the logs'));
	t.false(controller.getState().pending);
});

test('a blank follow-up is refused without calling the bridge', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', null);
	t.false(await controller.queue('   \n'));
	t.is(waiting.queueFollowUp.length, 0);
});

test('clearing removes the queued follow-up', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('later'));
	const clearing = controller.clear();
	t.deepEqual(waiting.clearFollowUp[0].input, {
		projectId: 'project',
		threadId: 'thread',
	});
	next(waiting.clearFollowUp).answer(threadState(null));
	t.true(await clearing);
	t.is(controller.getState().followUp, null);
});

test('a refused queue keeps the existing follow-up and shows the reason', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('first'));
	const queued = controller.queue('second');
	next(waiting.queueFollowUp).answer(refused('the thread is busy'));
	t.false(await queued);
	t.deepEqual(controller.getState().followUp, followUp('first'));
	t.is(controller.getState().error, 'the thread is busy');
	t.false(controller.getState().pending);
});

test('a bridge call that throws reports a generic failure', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', null);
	const queued = controller.queue('second');
	next(waiting.queueFollowUp).fail(new Error('ipc closed'));
	t.false(await queued);
	t.is(controller.getState().error, 'the composer update could not be saved');
	t.false(controller.getState().pending);
});

test('a late read for an earlier thread never replaces the current thread', async t => {
	const {controller, waiting, views} = fixture();
	const first = controller.select('project', 'a');
	const second = controller.select('project', 'b');
	t.is(waiting.get[0].input.threadId, 'a');
	t.is(waiting.get[1].input.threadId, 'b');
	waiting.get[1].answer(threadState(followUp('for b', 'armed')));
	await second;
	waiting.get[0].answer(threadState(followUp('for a', 'armed')));
	await first;
	t.is(controller.getState().threadId, 'b');
	t.deepEqual(controller.getState().followUp, followUp('for b', 'armed'));
	t.false(
		views.some(
			view => view.threadId === 'b' && view.followUp?.text === 'for a',
		),
	);
});

test('a queue that settles after a thread switch leaves the new thread alone', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'a', null);
	const queued = controller.queue('for a');
	const switching = controller.select('project', 'b');
	next(waiting.get).answer(threadState(null));
	await switching;
	next(waiting.queueFollowUp).answer(threadState(followUp('for a')));
	t.true(await queued);
	t.is(controller.getState().threadId, 'b');
	t.is(controller.getState().followUp, null);
});

test('a delayed claim is refused after switching away and back to its thread', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'a', followUp('for a', 'armed'));
	const claiming = controller.claimAuto();
	const switching = controller.select('project', 'b');
	next(waiting.get).answer(threadState(null));
	await switching;
	t.is(controller.getState().threadId, 'b');
	t.is(controller.getState().followUp, null);
	await openThread(controller, waiting, 'a', followUp('for a'));
	next(waiting.claimFollowUp).answer(claimed('for a'));
	t.deepEqual(await claiming, {status: 'unavailable'});
	t.deepEqual(controller.getState().followUp, followUp('for a'));
	t.is(controller.getState().claiming, null);
});

test('a second claim is refused while one is in flight', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a', 'armed'));
	const first = controller.claimAuto();
	t.is(controller.getState().claiming, 'auto');
	t.deepEqual(await controller.claimManual(), {status: 'busy'});
	t.is(waiting.claimFollowUp.length, 1);
	t.deepEqual(waiting.claimFollowUp[0].input, {
		projectId: 'project',
		threadId: 'thread',
		mode: 'auto',
	});
	next(waiting.claimFollowUp).answer(claimed('for a'));
	t.deepEqual(await first, {
		status: 'claimed',
		projectId: 'project',
		threadId: 'thread',
		text: 'for a',
		claimToken: 'claim-token-1',
		mode: 'auto',
	});
	const second = controller.claimManual();
	t.is(waiting.claimFollowUp.length, 1);
	next(waiting.claimFollowUp).answer(unclaimed(null));
	t.deepEqual(await second, {status: 'unavailable'});
});

test('a claim on another thread is not blocked by a claim still in flight', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'a', followUp('for a', 'armed'));
	const first = controller.claimAuto();
	const switching = controller.select('project', 'b');
	next(waiting.get).answer(threadState(followUp('for b', 'armed')));
	await switching;
	const second = controller.claimAuto();
	t.is(waiting.claimFollowUp.length, 2);
	t.is(waiting.claimFollowUp[1].input.threadId, 'b');
	waiting.claimFollowUp[1].answer(claimed('for b'));
	t.deepEqual(await second, {
		status: 'claimed',
		projectId: 'project',
		threadId: 'b',
		text: 'for b',
		claimToken: 'claim-token-1',
		mode: 'auto',
	});
	waiting.claimFollowUp[0].answer(unclaimed(followUp('for a', 'armed')));
	t.deepEqual(await first, {status: 'unavailable'});
	t.is(controller.getState().threadId, 'b');
	t.is(controller.getState().followUp, null);
});

test('an unclaimed answer keeps the remaining follow-up', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a'));
	const claiming = controller.claimManual();
	t.is(waiting.claimFollowUp[0].input.mode, 'manual');
	next(waiting.claimFollowUp).answer(unclaimed(followUp('for a')));
	t.deepEqual(await claiming, {status: 'unavailable'});
	t.deepEqual(controller.getState().followUp, followUp('for a'));
	t.is(controller.getState().claiming, null);
});

test('a claim applies the follow-up the bridge reports with its answer', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a', 'armed'));
	const claiming = controller.claimAuto();
	next(waiting.claimFollowUp).answer(
		claimed('for a', followUp('queued after the claim')),
	);
	t.deepEqual(await claiming, {
		status: 'claimed',
		projectId: 'project',
		threadId: 'thread',
		text: 'for a',
		claimToken: 'claim-token-1',
		mode: 'auto',
	});
	t.deepEqual(
		controller.getState().followUp,
		followUp('queued after the claim'),
	);
});

test('hold asks the bridge to transition an armed follow-up to held', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a', 'armed'));
	const holding = controller.hold();
	t.deepEqual(waiting.holdFollowUp[0].input, {
		projectId: 'project',
		threadId: 'thread',
	});
	next(waiting.holdFollowUp).answer(threadState(followUp('for a', 'held')));
	t.true(await holding);
	t.deepEqual(controller.getState().followUp, followUp('for a', 'held'));
});

test('a refused claim keeps the follow-up and reports why', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a', 'armed'));
	const claiming = controller.claimAuto();
	next(waiting.claimFollowUp).answer(refused('the thread is busy'));
	t.deepEqual(await claiming, {
		status: 'failed',
		message: 'the thread is busy',
	});
	t.deepEqual(controller.getState().followUp, followUp('for a', 'armed'));
	t.is(controller.getState().error, 'the thread is busy');
});

test('a claim that throws reports a generic failure', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a', 'armed'));
	const claiming = controller.claimAuto();
	next(waiting.claimFollowUp).fail(new Error('ipc closed'));
	t.deepEqual(await claiming, {
		status: 'failed',
		message: 'the follow-up could not be sent',
	});
	t.is(controller.getState().claiming, null);
});

test('a read started before a claim settled cannot overwrite the claimed state', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread', followUp('for a', 'armed'));
	const reading = controller.refresh();
	const claiming = controller.claimAuto();
	next(waiting.claimFollowUp).answer(claimed('for a'));
	await claiming;
	t.is(controller.getState().followUp, null);
	next(waiting.get).answer(threadState(followUp('for a', 'armed')));
	await reading;
	t.is(controller.getState().followUp, null);
});

test('dispose stops callbacks and ignores late answers', async t => {
	const {controller, waiting, views} = fixture();
	const opening = controller.select('project', 'thread');
	const count = views.length;
	controller.dispose();
	waiting.get[0].answer(threadState(followUp('late', 'armed')));
	await opening;
	t.is(views.length, count);
	t.false(await controller.queue('after dispose'));
	t.deepEqual(await controller.claimAuto(), {status: 'unavailable'});
	t.is(waiting.queueFollowUp.length, 0);
	t.is(waiting.claimFollowUp.length, 0);
	t.is(controller.getState().followUp, null);
});

test('citations and stashes update controller state and respect thread switches (#73)', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread-a', null);

	const citation: PassageCitation = {
		id: 'cit-1',
		rowKey: 'agent-0',
		quote: 'keep citations in memory',
		comment: 'check reload',
	};
	const adding = controller.addCitation(
		citation.rowKey,
		citation.quote,
		citation.comment,
	);
	next(waiting.addCitation).answer(ok(composerState(null, [citation], [])));
	t.true(await adding);
	t.deepEqual(controller.getState().citations, [citation]);

	controller.dropCitations([citation.id]);
	t.deepEqual(controller.getState().citations, []);

	const stash: DraftStash = {
		id: 'stash-1',
		text: 'draft to keep',
		preview: 'draft to keep',
	};
	const stashing = controller.stashDraft(stash.text);
	next(waiting.stashDraft).answer(ok(composerState(null, [], [stash])));
	t.true(await stashing);
	t.deepEqual(controller.getState().stashes, [stash]);

	const claiming = controller.claimStash(stash.id);
	next(waiting.claimStash).answer(
		ok<ClaimStashResult>({
			claimed: true,
			stashId: stash.id,
			claimToken: 'stash-token-1',
			text: stash.text,
			state: composerState(null, [], [stash]),
		}),
	);
	t.deepEqual(await claiming, {
		status: 'claimed',
		stashId: stash.id,
		claimToken: 'stash-token-1',
		text: stash.text,
	});
	t.deepEqual(controller.getState().stashes, [stash]);

	const consuming = controller.consumeStash(stash.id, 'stash-token-1');
	next(waiting.consumeStash).answer(ok(composerState(null, [], [])));
	t.true(await consuming);
	t.deepEqual(controller.getState().stashes, []);

	// Stale claimStash result after switching threads is dropped.
	const staleClaim = controller.claimStash();
	const switching = controller.select('project', 'thread-b');
	next(waiting.claimStash).answer(
		ok<ClaimStashResult>({
			claimed: true,
			stashId: 'stash-stale',
			claimToken: 'stash-token-2',
			text: 'stale draft',
			state: composerState(null, [], []),
		}),
	);
	next(waiting.get).answer(threadState(null));
	t.deepEqual(await staleClaim, {status: 'unavailable'});
	await switching;
	t.is(controller.getState().threadId, 'thread-b');
});

test('citationPending stays true until deferred addCitation and removeCitation settle (#73)', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread-a', null);
	t.false(controller.getState().citationPending);

	const citation: PassageCitation = {
		id: 'cit-deferred',
		rowKey: 'assistant:0',
		quote: 'deferred passage',
	};
	const adding = controller.addCitation(citation.rowKey, citation.quote);
	t.true(controller.getState().citationPending);
	t.deepEqual(controller.getState().citations, []);

	next(waiting.addCitation).answer(ok(composerState(null, [citation], [])));
	t.true(await adding);
	t.false(controller.getState().citationPending);
	t.deepEqual(controller.getState().citations, [citation]);

	const removing = controller.removeCitation(citation.id);
	t.true(controller.getState().citationPending);
	t.deepEqual(controller.getState().citations, [citation]);

	next(waiting.removeCitation).answer(ok(composerState(null, [], [])));
	t.true(await removing);
	t.false(controller.getState().citationPending);
	t.deepEqual(controller.getState().citations, []);
});

test('overlapping stashDraft and claimStash calls on the same thread are guarded while pending (#73)', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread-a', null);
	t.false(controller.getState().stashPending);

	const stash: DraftStash = {
		id: 'stash-1',
		text: 'draft one',
		preview: 'draft one',
	};
	const firstStash = controller.stashDraft(stash.text);
	t.true(controller.getState().stashPending);
	t.false(await controller.stashDraft('duplicate while pending'));
	t.deepEqual(await controller.claimStash(), {status: 'unavailable'});
	t.is(waiting.stashDraft.length, 1);
	t.is(waiting.claimStash.length, 0);

	next(waiting.stashDraft).answer(ok(composerState(null, [], [stash])));
	t.true(await firstStash);
	t.false(controller.getState().stashPending);

	const firstClaim = controller.claimStash(stash.id);
	t.true(controller.getState().stashPending);
	t.deepEqual(await controller.claimStash(stash.id), {status: 'unavailable'});
	t.false(await controller.stashDraft('while claiming'));
	t.is(waiting.claimStash.length, 1);
	t.is(waiting.stashDraft.length, 0);

	next(waiting.claimStash).answer(
		ok<ClaimStashResult>({
			claimed: true,
			stashId: stash.id,
			claimToken: 'tok-1',
			text: stash.text,
			state: composerState(null, [], [stash]),
		}),
	);
	t.is((await firstClaim).status, 'claimed');
	t.false(controller.getState().stashPending);
});

test('pending stashDraft and pending queue mutually block overlapping draft writes in both orderings (#73)', async t => {
	const {controller, waiting} = fixture();
	await openThread(controller, waiting, 'thread-a', null);
	t.false(controller.getState().draftPending);

	// Ordering 1: deferred stashDraft blocks queue until settled.
	const stashing = controller.stashDraft('shared draft');
	t.true(controller.getState().draftPending);
	t.false(await controller.queue('shared draft'));
	t.is(waiting.stashDraft.length, 1);
	t.is(waiting.queueFollowUp.length, 0);
	next(waiting.stashDraft).answer(
		ok(
			composerState(
				null,
				[],
				[{id: 's-1', text: 'shared draft', preview: 'shared draft'}],
			),
		),
	);
	t.true(await stashing);
	t.false(controller.getState().draftPending);

	// Ordering 2: deferred queue blocks stashDraft and claimStash until settled.
	const queueing = controller.queue('queued draft');
	t.true(controller.getState().draftPending);
	t.false(await controller.stashDraft('queued draft'));
	t.deepEqual(await controller.claimStash(), {status: 'unavailable'});
	t.is(waiting.queueFollowUp.length, 1);
	t.is(waiting.stashDraft.length, 0);
	t.is(waiting.claimStash.length, 0);
	next(waiting.queueFollowUp).answer(
		ok(composerState(followUp('queued draft'))),
	);
	t.true(await queueing);
	t.false(controller.getState().draftPending);
});
