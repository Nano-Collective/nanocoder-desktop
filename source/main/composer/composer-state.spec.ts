import test, {type ExecutionContext} from 'ava';
import {
	type CitationConsumptionItem,
	type ComposerStateOptions,
	createComposerStateService,
} from '@/main/composer/composer-state';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ClaimFollowUpResult,
	type ComposerThreadState,
	MAX_CITATION_COMMENT_LENGTH,
	MAX_CITATION_QUOTE_LENGTH,
	MAX_CITATIONS_PER_THREAD,
	MAX_COMPOSER_BYTES,
	MAX_COMPOSER_THREADS,
	MAX_FOLLOW_UP_LENGTH,
	MAX_STASH_LENGTH,
	MAX_STASH_PREVIEW_LENGTH,
	MAX_STASHES_PER_THREAD,
	type QueuedFollowUp,
} from '@/shared/composer';

const projectA = '11111111-1111-4111-8111-111111111111';
const projectB = '22222222-2222-4222-8222-222222222222';
const threadA = '33333333-3333-4333-8333-333333333333';
const threadB = '44444444-4444-4444-8444-444444444444';
const threadC = '55555555-5555-4555-8555-555555555555';
const ref = {projectId: projectA, threadId: threadA};
const unknownId = '66666666-6666-4666-8666-666666666666';
const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// Four UTF-8 bytes and two UTF-16 units per emoji.
const emoji = '😀'.repeat(MAX_FOLLOW_UP_LENGTH / 2);

interface Run {
	projectId: string;
	threadId: string;
	turnId: string;
}

function keyOf(projectId: string, threadId: string): string {
	return `${projectId}:${threadId}`;
}

// Fake thread store: which threads exist, take follow-ups and run turns.
function fixture(
	threads: Array<[string, string]> = [
		[projectA, threadA],
		[projectA, threadB],
		[projectB, threadC],
	],
) {
	const known = new Set(
		threads.map(([projectId, threadId]) => keyOf(projectId, threadId)),
	);
	const viewOnly = new Set<string>();
	const runs = new Map<string, Run>();
	const options: ComposerStateOptions = {
		hasThread: (projectId, threadId) => known.has(keyOf(projectId, threadId)),
		isThreadMutable: (projectId, threadId) =>
			!viewOnly.has(keyOf(projectId, threadId)),
		activeTurnId: (projectId, threadId) =>
			runs.get(keyOf(projectId, threadId))?.turnId ?? null,
		isProjectBusy: (projectId, excludeThreadId) =>
			[...runs.values()].some(
				run => run.projectId === projectId && run.threadId !== excludeThreadId,
			),
	};
	return {
		service: createComposerStateService(options),
		start(projectId: string, threadId: string, turnId: string) {
			runs.set(keyOf(projectId, threadId), {projectId, threadId, turnId});
		},
		end(projectId: string, threadId: string) {
			runs.delete(keyOf(projectId, threadId));
		},
		makeViewOnly(projectId: string, threadId: string) {
			viewOnly.add(keyOf(projectId, threadId));
		},
	};
}

// The composer state of a thread with this follow-up and no citations or stashes.
function withFollowUp(followUp: QueuedFollowUp | null): ComposerThreadState {
	return {followUp, citations: [], stashes: []};
}

// A queued follow-up whose turn ended naturally and left the project idle.
function endedFollowUp(text: string) {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	return f;
}

function refused(
	t: ExecutionContext,
	code: IpcFailure['code'],
	work: () => unknown,
) {
	t.is(t.throws(work, {instanceOf: IpcFailure})?.code, code);
}

test('the citation and stash limits are the ones set for issue #73', t => {
	t.deepEqual(
		{
			quote: MAX_CITATION_QUOTE_LENGTH,
			comment: MAX_CITATION_COMMENT_LENGTH,
			citations: MAX_CITATIONS_PER_THREAD,
			stashes: MAX_STASHES_PER_THREAD,
			stash: MAX_STASH_LENGTH,
			preview: MAX_STASH_PREVIEW_LENGTH,
		},
		{
			quote: 4_000,
			comment: 1_000,
			citations: 10,
			stashes: 10,
			stash: 100_000,
			preview: 80,
		},
	);
});

test('get reports no follow-up until one is queued', t => {
	const {service} = fixture();
	t.deepEqual(service.get(ref), withFollowUp(null));
});

test('a held follow-up requires a fresh manual claim after an automatic claim', t => {
	const text = 'wait for a fresh manual claim';
	const {service} = endedFollowUp(text);
	const auto = service.claimFollowUp({...ref, mode: 'auto'});
	if (!auto.claimed) return t.fail('Expected an automatic claim');
	service.holdFollowUp(ref);
	const manual = service.claimFollowUp({...ref, mode: 'manual'});
	if (!manual.claimed) return t.fail('Expected a manual claim');
	t.not(auto.claimToken, manual.claimToken);
	const consume = (token: string, mode: 'auto' | 'manual') =>
		service.consumeClaim(projectA, threadA, {token, mode}, text);
	t.false(consume(auto.claimToken, 'manual'));
	t.false(consume(manual.claimToken, 'auto'));
	t.true(consume(manual.claimToken, 'manual'));
});

test('queueFollowUp stores trimmed text as armed while its own turn runs', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	const state = f.service.queueFollowUp({...ref, text: '  next step\n'});
	t.deepEqual(state, withFollowUp({text: 'next step', status: 'armed'}));
	t.deepEqual(f.service.get(ref), state);
});

test('queueFollowUp stores a held follow-up when no turn is running', t => {
	const {service} = fixture();
	t.deepEqual(
		service.queueFollowUp({...ref, text: 'next step'}),
		withFollowUp({text: 'next step', status: 'held'}),
	);
});

test('a new follow-up replaces the previous one for the same thread', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'first'});
	t.deepEqual(
		f.service.queueFollowUp({...ref, text: 'second'}),
		withFollowUp({text: 'second', status: 'armed'}),
	);
});

test('unknown threads are refused with NOT_FOUND and store nothing', t => {
	const {service} = fixture();
	const unknown = {projectId: projectB, threadId: threadA};
	refused(t, 'NOT_FOUND', () =>
		service.queueFollowUp({...unknown, text: 'next step'}),
	);
	refused(t, 'NOT_FOUND', () =>
		service.claimFollowUp({...unknown, mode: 'manual'}),
	);
	t.deepEqual(service.get(unknown), withFollowUp(null));
});

test('a view-only thread is refused with DENIED and keeps its follow-up', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'kept'});
	f.makeViewOnly(projectA, threadA);
	refused(t, 'DENIED', () => f.service.queueFollowUp({...ref, text: 'new'}));
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'kept', status: 'armed'}),
	);
});

test('a view-only thread cannot release its follow-up, but the user can discard it', t => {
	const f = endedFollowUp('kept');
	f.makeViewOnly(projectA, threadA);
	const kept = withFollowUp({text: 'kept', status: 'armed'});
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: kept,
	});
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'manual'}), {
		claimed: false,
		state: kept,
	});
	t.deepEqual(f.service.clearFollowUp(ref), withFollowUp(null));
});

test('empty or whitespace-only follow-ups are refused with VALIDATION', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	for (const text of ['', ' ', '\n\t  ']) {
		refused(t, 'VALIDATION', () => f.service.queueFollowUp({...ref, text}));
	}
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('follow-ups over the limit after trimming are refused, never truncated', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	const tooLong = 'x'.repeat(MAX_FOLLOW_UP_LENGTH + 1);
	refused(t, 'LIMIT', () => f.service.queueFollowUp({...ref, text: tooLong}));
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	const padded = `  ${'x'.repeat(MAX_FOLLOW_UP_LENGTH)}  `;
	t.is(
		f.service.queueFollowUp({...ref, text: padded}).followUp?.text,
		'x'.repeat(MAX_FOLLOW_UP_LENGTH),
	);
});

test('a thread cannot queue while another thread in its project runs (CHAT-17)', t => {
	const f = fixture();
	f.start(projectA, threadB, 'turn-b');
	refused(t, 'BUSY', () =>
		f.service.queueFollowUp({...ref, text: 'next step'}),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('a running turn in another project does not block a follow-up', t => {
	const f = fixture();
	f.start(projectB, threadC, 'turn-c');
	f.start(projectA, threadA, 'turn-1');
	t.deepEqual(
		f.service.queueFollowUp({...ref, text: 'next step'}),
		withFollowUp({text: 'next step', status: 'armed'}),
	);
});

test('follow-ups are keyed by project as well as thread', t => {
	const f = fixture([
		[projectA, threadA],
		[projectB, threadA],
	]);
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'mine'});
	t.deepEqual(
		f.service.get({projectId: projectB, threadId: threadA}),
		withFollowUp(null),
	);
});

test('no more than 128 threads hold a follow-up at once', t => {
	const threadIds = Array.from(
		{length: MAX_COMPOSER_THREADS + 1},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	for (const threadId of threadIds.slice(0, MAX_COMPOSER_THREADS)) {
		f.service.queueFollowUp({projectId: projectA, threadId, text: 'next step'});
	}
	const extra = {
		projectId: projectA,
		threadId: `thread-${MAX_COMPOSER_THREADS}`,
	};
	refused(t, 'LIMIT', () =>
		f.service.queueFollowUp({...extra, text: 'next step'}),
	);
	t.deepEqual(f.service.get(extra), withFollowUp(null));
	// A thread that already holds a follow-up can still replace it at the limit.
	t.is(
		f.service.queueFollowUp({
			projectId: projectA,
			threadId: 'thread-0',
			text: 'again',
		}).followUp?.text,
		'again',
	);
});

test('stored follow-ups are capped by UTF-8 bytes across threads', t => {
	const bytesEach = Buffer.byteLength(emoji);
	const fits = Math.floor(MAX_COMPOSER_BYTES / bytesEach);
	// Counting characters instead of bytes would let every thread fit.
	t.true(fits * emoji.length < MAX_COMPOSER_BYTES);
	const threads = Array.from(
		{length: fits + 1},
		(_, index): [string, string] => [projectA, `thread-${index}`],
	);
	const f = fixture(threads);
	for (const [projectId, threadId] of threads.slice(0, fits)) {
		f.service.queueFollowUp({projectId, threadId, text: emoji});
	}
	const [lastProject, lastThread] = threads[fits];
	refused(t, 'LIMIT', () =>
		f.service.queueFollowUp({
			projectId: lastProject,
			threadId: lastThread,
			text: emoji,
		}),
	);
	t.deepEqual(
		f.service.get({projectId: lastProject, threadId: lastThread}),
		withFollowUp(null),
	);
	t.is(
		f.service.get({projectId: projectA, threadId: 'thread-0'}).followUp?.text,
		emoji,
	);
});

test('the byte cap is inclusive, and a replacement counts only its size change', t => {
	const bytesEach = Buffer.byteLength(emoji);
	const fits = Math.floor(MAX_COMPOSER_BYTES / bytesEach);
	const spare = MAX_COMPOSER_BYTES - fits * bytesEach;
	const threads = Array.from(
		{length: fits + 3},
		(_, index): [string, string] => [projectA, `thread-${index}`],
	);
	const f = fixture(threads);
	const queue = (index: number, text: string) => {
		const [projectId, threadId] = threads[index];
		return f.service.queueFollowUp({projectId, threadId, text});
	};
	for (let index = 0; index < fits; index++) queue(index, emoji);
	// Replacing a full-size follow-up with one of the same size still fits.
	queue(0, emoji);
	// The spare bytes are filled exactly, in two texts that each fit the limit.
	queue(fits, 'y'.repeat(MAX_FOLLOW_UP_LENGTH));
	queue(fits + 1, 'z'.repeat(spare - MAX_FOLLOW_UP_LENGTH));
	refused(t, 'LIMIT', () => queue(fits + 2, 'w'));
	t.deepEqual(
		f.service.get({projectId: projectA, threadId: `thread-${fits + 2}`}),
		withFollowUp(null),
	);
});

test('an auto claim returns a token and preserves the follow-up until consumed at admission', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	const claim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'next step');
	t.truthy(claim.claimToken);
	t.deepEqual(claim.state, withFollowUp({text: 'next step', status: 'armed'}));
	// Still preserved until prompt admission consumes it.
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'next step', status: 'armed'}),
	);
	t.false(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'different text',
		),
	);
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.false(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
});

test('an auto claim waits for a natural end even when the project looks idle', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.end(projectA, threadA);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: withFollowUp({text: 'next step', status: 'armed'}),
	});
});

test('a turn waiting for approval keeps its follow-up in both modes', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	const kept: ClaimFollowUpResult = {
		claimed: false,
		state: withFollowUp({text: 'next step', status: 'armed'}),
	};
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), kept);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'manual'}), kept);
	t.deepEqual(f.service.get(ref), kept.state);
});

test('claims wait while any thread in the project runs', t => {
	const f = endedFollowUp('next step');
	f.start(projectA, threadB, 'turn-b');
	const kept: ClaimFollowUpResult = {
		claimed: false,
		state: withFollowUp({text: 'next step', status: 'armed'}),
	};
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), kept);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'manual'}), kept);
	f.end(projectA, threadB);
	const claim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'next step');
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('a manual claim releases an armed follow-up only once the project is idle', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	t.false(f.service.claimFollowUp({...ref, mode: 'manual'}).claimed);
	f.end(projectA, threadA);
	const claim = f.service.claimFollowUp({...ref, mode: 'manual'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'next step');
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('an interrupted turn holds its follow-up, so only a manual claim releases it', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.onTurnInterrupted(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	const held = withFollowUp({text: 'next step', status: 'held'});
	t.deepEqual(f.service.get(ref), held);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: held,
	});
	const claim = f.service.claimFollowUp({...ref, mode: 'manual'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'next step');
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('an interruption only holds an armed follow-up for the same turn', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.onTurnInterrupted(projectA, threadA, 'turn-0');
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'next step', status: 'armed'}),
	);
	f.service.onTurnInterrupted(projectA, threadA);
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'next step', status: 'held'}),
	);
});

test('a natural end for another turn does not arm an auto claim', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-0');
	f.end(projectA, threadA);
	t.false(f.service.claimFollowUp({...ref, mode: 'auto'}).claimed);
});

test('a replacement follow-up is bound to the turn running when it was queued', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'first'});
	f.start(projectA, threadA, 'turn-2');
	f.service.queueFollowUp({...ref, text: 'second'});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	t.false(f.service.claimFollowUp({...ref, mode: 'auto'}).claimed);
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-2');
	const claim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'second');
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'second',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('an auto claim consumed once prevents a later manual claim', t => {
	const f = endedFollowUp('next step');
	const autoClaim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(autoClaim.claimed);
	if (!autoClaim.claimed) return;
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: autoClaim.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'manual'}), {
		claimed: false,
		state: withFollowUp(null),
	});
});

test('a manual claim consumed once prevents a later auto claim', t => {
	const f = endedFollowUp('next step');
	const manualClaim = f.service.claimFollowUp({...ref, mode: 'manual'});
	t.true(manualClaim.claimed);
	if (!manualClaim.claimed) return;
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: manualClaim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: withFollowUp(null),
	});
});

test('duplicate auto claim tokens can only be consumed once', t => {
	const f = endedFollowUp('next step');
	const first = f.service.claimFollowUp({...ref, mode: 'auto'});
	const second = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(first.claimed);
	t.true(second.claimed);
	if (!first.claimed || !second.claimed) return;
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: first.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.false(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: second.claimToken, mode: 'auto'},
			'next step',
		),
	);
});

test('holdFollowUp and onTurnStarted hold a stale armed follow-up so it cannot auto-send later', t => {
	const f = endedFollowUp('next step');
	const claim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.deepEqual(
		f.service.holdFollowUp(ref),
		withFollowUp({text: 'next step', status: 'held'}),
	);
	t.false(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
	const g = endedFollowUp('from turn 1');
	g.service.onTurnStarted(projectA, threadA, 'turn-2');
	t.deepEqual(
		g.service.get(ref),
		withFollowUp({text: 'from turn 1', status: 'held'}),
	);
	t.false(g.service.claimFollowUp({...ref, mode: 'auto'}).claimed);
});

test('claims without a follow-up release nothing in either mode', t => {
	const {service} = fixture();
	t.deepEqual(service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: withFollowUp(null),
	});
	t.deepEqual(service.claimFollowUp({...ref, mode: 'manual'}), {
		claimed: false,
		state: withFollowUp(null),
	});
});

test('a reload after a natural end holds the follow-up for a manual claim only', t => {
	const f = endedFollowUp('next step');
	f.service.holdProject(projectA);
	const held = withFollowUp({text: 'next step', status: 'held'});
	t.deepEqual(f.service.get(ref), held);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: held,
	});
	const claim = f.service.claimFollowUp({...ref, mode: 'manual'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.text, 'next step');
	t.true(
		f.service.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('a natural end reported after a reload does not arm a held follow-up', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.holdProject(projectA);
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	t.false(f.service.claimFollowUp({...ref, mode: 'auto'}).claimed);
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'next step', status: 'held'}),
	);
});

test('holdProject and holdAll keep the text and only change armed follow-ups', t => {
	const f = fixture();
	const other = {projectId: projectB, threadId: threadC};
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'first'});
	f.start(projectB, threadC, 'turn-c');
	f.service.queueFollowUp({...other, text: 'second'});
	f.service.holdProject(projectA);
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'first', status: 'held'}),
	);
	t.deepEqual(
		f.service.get(other),
		withFollowUp({text: 'second', status: 'armed'}),
	);
	f.service.holdAll();
	t.deepEqual(
		f.service.get(other),
		withFollowUp({text: 'second', status: 'held'}),
	);
});

test('clearFollowUp removes the follow-up and can be repeated', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	t.deepEqual(f.service.clearFollowUp(ref), withFollowUp(null));
	t.deepEqual(f.service.clearFollowUp(ref), withFollowUp(null));
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('clearThread and clearProject remove only their own follow-ups', t => {
	const f = fixture();
	const sibling = {projectId: projectA, threadId: threadB};
	const other = {projectId: projectB, threadId: threadC};
	for (const target of [ref, sibling, other]) {
		f.service.queueFollowUp({...target, text: 'next step'});
	}
	f.service.clearThread(projectA, threadA);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.deepEqual(
		f.service.get(sibling),
		withFollowUp({text: 'next step', status: 'held'}),
	);
	f.service.clearProject(projectA);
	t.deepEqual(f.service.get(sibling), withFollowUp(null));
	t.deepEqual(
		f.service.get(other),
		withFollowUp({text: 'next step', status: 'held'}),
	);
});

test('dispose clears every follow-up', t => {
	const f = fixture();
	f.service.queueFollowUp({...ref, text: 'first'});
	f.service.queueFollowUp({
		projectId: projectB,
		threadId: threadC,
		text: 'second',
	});
	f.service.dispose();
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.deepEqual(
		f.service.get({projectId: projectB, threadId: threadC}),
		withFollowUp(null),
	);
});

test('turn events for unknown threads are ignored', t => {
	const {service} = fixture();
	t.notThrows(() => {
		service.onTurnEndedNatural(projectB, threadA, 'turn-1');
		service.onTurnInterrupted(projectB, threadA);
	});
	t.deepEqual(
		service.get({projectId: projectB, threadId: threadA}),
		withFollowUp(null),
	);
});

test('addCitation keeps the passage exactly and returns it with an id', t => {
	const {service} = fixture();
	const quote = '  first line\n\tsecond line  ';
	const state = service.addCitation({...ref, rowKey: 'message-1', quote});
	t.deepEqual(state.followUp, null);
	t.is(state.citations.length, 1);
	const [citation] = state.citations;
	t.regex(citation.id, uuid);
	t.deepEqual(citation, {id: citation.id, rowKey: 'message-1', quote});
	t.deepEqual(service.get(ref), state);
});

test('a citation comment is trimmed, and a blank one is stored as none', t => {
	const {service} = fixture();
	service.addCitation({
		...ref,
		rowKey: 'message-1',
		quote: 'alpha',
		comment: '  why this  ',
	});
	const state = service.addCitation({
		...ref,
		rowKey: 'message-2',
		quote: 'beta',
		comment: ' \n ',
	});
	const [withComment, blank] = state.citations;
	t.is(withComment.comment, 'why this');
	t.false('comment' in blank);
	t.deepEqual(blank, {id: blank.id, rowKey: 'message-2', quote: 'beta'});
});

test('a citation needs a message and a non-blank passage', t => {
	const {service} = fixture();
	for (const input of [
		{rowKey: '', quote: 'passage'},
		{rowKey: '  ', quote: 'passage'},
		{rowKey: 'message-1', quote: ''},
		{rowKey: 'message-1', quote: ' \n\t '},
	]) {
		refused(t, 'VALIDATION', () => service.addCitation({...ref, ...input}));
	}
	t.deepEqual(service.get(ref), withFollowUp(null));
});

test('a passage or comment over its limit is refused with LIMIT, never cut', t => {
	const {service} = fixture();
	refused(t, 'LIMIT', () =>
		service.addCitation({
			...ref,
			rowKey: 'message-1',
			quote: 'x'.repeat(MAX_CITATION_QUOTE_LENGTH + 1),
		}),
	);
	refused(t, 'LIMIT', () =>
		service.addCitation({
			...ref,
			rowKey: 'message-1',
			quote: 'quote',
			comment: 'x'.repeat(MAX_CITATION_COMMENT_LENGTH + 1),
		}),
	);
	t.deepEqual(service.get(ref), withFollowUp(null));
	// The comment is measured after trimming, so padding does not count.
	const [citation] = service.addCitation({
		...ref,
		rowKey: 'message-1',
		quote: 'x'.repeat(MAX_CITATION_QUOTE_LENGTH),
		comment: `  ${'y'.repeat(MAX_CITATION_COMMENT_LENGTH)}  `,
	}).citations;
	t.is(citation.quote.length, MAX_CITATION_QUOTE_LENGTH);
	t.is(citation.comment, 'y'.repeat(MAX_CITATION_COMMENT_LENGTH));
});

test('a thread holds at most 10 citations, and the 11th is refused', t => {
	const f = fixture();
	for (let index = 0; index < MAX_CITATIONS_PER_THREAD; index++) {
		f.service.addCitation({
			...ref,
			rowKey: `message-${index}`,
			quote: `passage ${index}`,
		});
	}
	const full = f.service.get(ref);
	t.is(full.citations.length, MAX_CITATIONS_PER_THREAD);
	refused(t, 'LIMIT', () =>
		f.service.addCitation({
			...ref,
			rowKey: 'message-extra',
			quote: 'one too many',
		}),
	);
	t.deepEqual(f.service.get(ref), full);
	// The sibling thread has its own allowance.
	const sibling = {projectId: projectA, threadId: threadB};
	t.is(
		f.service.addCitation({...sibling, rowKey: 'message-1', quote: 'fine'})
			.citations.length,
		1,
	);
});

test('removeCitation drops only the named citation, and unknown ids change nothing', t => {
	const f = fixture();
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'first'});
	f.service.addCitation({...ref, rowKey: 'message-2', quote: 'second'});
	const [first, second] = f.service.get(ref).citations;
	t.deepEqual(
		f.service.get(ref).citations.map(citation => citation.quote),
		['first', 'second'],
	);
	t.deepEqual(
		f.service.removeCitation({...ref, citationId: first.id}).citations,
		[second],
	);
	t.deepEqual(
		f.service.removeCitation({...ref, citationId: first.id}).citations,
		[second],
	);
	t.deepEqual(
		f.service.removeCitation({...ref, citationId: unknownId}).citations,
		[second],
	);
	t.deepEqual(
		f.service.removeCitation({...ref, citationId: second.id}),
		withFollowUp(null),
	);
});

test('citations and stashes are kept per project and thread', t => {
	const f = fixture([
		[projectA, threadA],
		[projectA, threadB],
		[projectB, threadA],
	]);
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...ref, text: 'alpha draft'});
	const [citation] = f.service.get(ref).citations;
	const [stash] = f.service.get(ref).stashes;
	const sibling = {projectId: projectA, threadId: threadB};
	const otherProject = {projectId: projectB, threadId: threadA};
	t.deepEqual(f.service.get(sibling), withFollowUp(null));
	t.deepEqual(f.service.get(otherProject), withFollowUp(null));
	const item = {id: citation.id, quote: 'alpha'};
	t.false(
		f.service.canConsumeCitations(sibling.projectId, sibling.threadId, [item]),
	);
	t.false(
		f.service.consumeCitations(otherProject.projectId, otherProject.threadId, [
			item,
		]),
	);
	t.false(f.service.popStash({...sibling, stashId: stash.id}).restored);
	t.is(f.service.get(ref).citations.length, 1);
	t.is(f.service.get(ref).stashes.length, 1);
});

test('citations are consumed only with their exact id, passage and comment', t => {
	const f = fixture();
	f.service.addCitation({
		...ref,
		rowKey: 'message-1',
		quote: 'alpha',
		comment: 'keep this',
	});
	f.service.addCitation({...ref, rowKey: 'message-2', quote: 'beta'});
	const [withComment, plain] = f.service.get(ref).citations;
	const exact: CitationConsumptionItem[] = [
		{id: withComment.id, quote: 'alpha', comment: 'keep this'},
		{id: plain.id, quote: 'beta'},
	];
	const mismatches: CitationConsumptionItem[][] = [
		[{...exact[0], quote: 'ALPHA'}],
		[{...exact[0], comment: 'other'}],
		[{id: withComment.id, quote: 'alpha'}],
		[{id: plain.id, quote: 'beta', comment: ''}],
		[{id: unknownId, quote: 'alpha'}],
		[exact[0], exact[0]],
	];
	for (const items of mismatches) {
		t.false(f.service.canConsumeCitations(projectA, threadA, items));
		t.false(f.service.consumeCitations(projectA, threadA, items));
	}
	t.is(f.service.get(ref).citations.length, 2);
	t.true(f.service.canConsumeCitations(projectA, threadA, exact));
	t.true(f.service.consumeCitations(projectA, threadA, exact));
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('consumeCitations is all or nothing, and a consumed citation cannot return', t => {
	const f = fixture();
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.addCitation({...ref, rowKey: 'message-2', quote: 'beta'});
	const [alpha, beta] = f.service.get(ref).citations;
	t.false(
		f.service.consumeCitations(projectA, threadA, [
			{id: alpha.id, quote: 'alpha'},
			{id: beta.id, quote: 'not beta'},
		]),
	);
	t.deepEqual(f.service.get(ref).citations, [alpha, beta]);
	t.true(
		f.service.consumeCitations(projectA, threadA, [
			{id: alpha.id, quote: 'alpha'},
		]),
	);
	t.deepEqual(f.service.get(ref).citations, [beta]);
	t.false(
		f.service.consumeCitations(projectA, threadA, [
			{id: alpha.id, quote: 'alpha'},
		]),
	);
	t.deepEqual(f.service.get(ref).citations, [beta]);
});

test('an empty consumption list passes and changes nothing', t => {
	const f = fixture();
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	const before = f.service.get(ref);
	t.true(f.service.canConsumeCitations(projectA, threadA, []));
	t.true(f.service.consumeCitations(projectA, threadA, []));
	t.deepEqual(f.service.get(ref), before);
});

test('a view-only thread cannot consume its citations, but the user can discard them', t => {
	const f = fixture();
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	const [citation] = f.service.get(ref).citations;
	const item = {id: citation.id, quote: 'alpha'};
	f.makeViewOnly(projectA, threadA);
	t.false(f.service.canConsumeCitations(projectA, threadA, [item]));
	t.false(f.service.consumeCitations(projectA, threadA, [item]));
	t.deepEqual(f.service.get(ref).citations, [citation]);
	t.deepEqual(
		f.service.removeCitation({...ref, citationId: citation.id}),
		withFollowUp(null),
	);
});

test('stashDraft keeps the draft exactly and lists the newest stash first', t => {
	const f = fixture();
	f.service.stashDraft({...ref, text: '  first draft\n'});
	const state = f.service.stashDraft({...ref, text: 'second draft'});
	t.deepEqual(
		state.stashes.map(stash => stash.text),
		['second draft', '  first draft\n'],
	);
	t.deepEqual(
		state.stashes.map(stash => stash.preview),
		['second draft', 'first draft'],
	);
	t.deepEqual(f.service.get(ref), state);
});

test('a stash preview is the first non-empty line, collapsed and cut to 80 characters', t => {
	const f = fixture();
	const cases: Array<[text: string, preview: string]> = [
		['\n\n   alpha    beta\n gamma', 'alpha beta'],
		['\r\n\t\r\nfirst\r\nsecond', 'first'],
		[
			'x'.repeat(MAX_STASH_PREVIEW_LENGTH),
			'x'.repeat(MAX_STASH_PREVIEW_LENGTH),
		],
		[
			'x'.repeat(MAX_STASH_PREVIEW_LENGTH + 1),
			`${'x'.repeat(MAX_STASH_PREVIEW_LENGTH - 1)}…`,
		],
		[
			'😀'.repeat(MAX_STASH_PREVIEW_LENGTH + 5),
			`${'😀'.repeat(MAX_STASH_PREVIEW_LENGTH - 1)}…`,
		],
	];
	for (const [text, preview] of cases) {
		const [stash] = f.service.stashDraft({...ref, text}).stashes;
		t.is(stash.preview, preview);
	}
});

test('a blank draft is refused with VALIDATION and an over-long draft with LIMIT', t => {
	const f = fixture();
	for (const text of ['', ' ', '\n\t  ']) {
		refused(t, 'VALIDATION', () => f.service.stashDraft({...ref, text}));
	}
	refused(t, 'LIMIT', () =>
		f.service.stashDraft({...ref, text: 'x'.repeat(MAX_STASH_LENGTH + 1)}),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	const longest = 'x'.repeat(MAX_STASH_LENGTH);
	const [stash] = f.service.stashDraft({...ref, text: longest}).stashes;
	t.is(stash.text, longest);
});

test('a thread holds at most 10 stashed drafts, and the 11th is refused', t => {
	const f = fixture();
	for (let index = 0; index < MAX_STASHES_PER_THREAD; index++) {
		f.service.stashDraft({...ref, text: `draft ${index}`});
	}
	const full = f.service.get(ref);
	t.is(full.stashes.length, MAX_STASHES_PER_THREAD);
	refused(t, 'LIMIT', () =>
		f.service.stashDraft({...ref, text: 'one too many'}),
	);
	t.deepEqual(f.service.get(ref), full);
});

test('popStash restores one stash by id and leaves the others', t => {
	const f = fixture();
	f.service.stashDraft({...ref, text: 'older draft'});
	f.service.stashDraft({...ref, text: 'newer draft'});
	const [newer, older] = f.service.get(ref).stashes;
	t.deepEqual(f.service.popStash({...ref, stashId: older.id}), {
		restored: true,
		text: 'older draft',
		state: {followUp: null, citations: [], stashes: [newer]},
	});
	t.deepEqual(f.service.get(ref).stashes, [newer]);
});

test('popStash without an id restores only when exactly one stash is stored', t => {
	const f = fixture();
	t.deepEqual(f.service.popStash(ref), {
		restored: false,
		state: withFollowUp(null),
	});
	f.service.stashDraft({...ref, text: 'one'});
	f.service.stashDraft({...ref, text: 'two'});
	t.false(f.service.popStash(ref).restored);
	t.is(f.service.get(ref).stashes.length, 2);
	const [two] = f.service.get(ref).stashes;
	t.true(f.service.popStash({...ref, stashId: two.id}).restored);
	t.deepEqual(f.service.popStash(ref), {
		restored: true,
		text: 'one',
		state: withFollowUp(null),
	});
	t.deepEqual(f.service.popStash(ref), {
		restored: false,
		state: withFollowUp(null),
	});
});

test('popStash with an unknown id restores nothing, and a restored stash is gone', t => {
	const f = fixture();
	const state = f.service.stashDraft({...ref, text: 'draft'});
	const [draft] = state.stashes;
	t.deepEqual(f.service.popStash({...ref, stashId: unknownId}), {
		restored: false,
		state,
	});
	t.deepEqual(f.service.popStash({...ref, stashId: draft.id}), {
		restored: true,
		text: 'draft',
		state: withFollowUp(null),
	});
	t.deepEqual(f.service.popStash({...ref, stashId: draft.id}), {
		restored: false,
		state: withFollowUp(null),
	});
});

test('citation and stash changes are refused for unknown or view-only threads', t => {
	const f = fixture();
	const unknown = {projectId: projectB, threadId: threadA};
	refused(t, 'NOT_FOUND', () =>
		f.service.addCitation({...unknown, rowKey: 'message-1', quote: 'alpha'}),
	);
	refused(t, 'NOT_FOUND', () =>
		f.service.stashDraft({...unknown, text: 'draft'}),
	);
	refused(t, 'NOT_FOUND', () =>
		f.service.popStash({...unknown, stashId: unknownId}),
	);
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...ref, text: 'draft'});
	f.makeViewOnly(projectA, threadA);
	refused(t, 'DENIED', () =>
		f.service.addCitation({...ref, rowKey: 'message-2', quote: 'beta'}),
	);
	refused(t, 'DENIED', () => f.service.stashDraft({...ref, text: 'more'}));
	refused(t, 'DENIED', () => f.service.popStash(ref));
	t.is(f.service.get(ref).citations.length, 1);
	t.is(f.service.get(ref).stashes.length, 1);
});

test('holds and turn events never drop citations or stashes', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...ref, text: 'draft'});
	const {citations, stashes} = f.service.get(ref);
	const held = withFollowUp({text: 'next step', status: 'held'});
	f.service.onTurnInterrupted(projectA, threadA, 'turn-1');
	t.deepEqual(f.service.get(ref), {...held, citations, stashes});
	f.service.holdOtherThreads(projectA, threadB);
	f.service.holdProject(projectA);
	f.service.onTurnStarted(projectA, threadA, 'turn-2');
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-2');
	f.service.holdAll();
	t.deepEqual(f.service.get(ref), {...held, citations, stashes});
});

test('a reload keeps citations and stashes, which stay usable afterwards', t => {
	const f = fixture();
	f.service.addCitation({
		...ref,
		rowKey: 'message-1',
		quote: 'alpha',
		comment: 'why',
	});
	f.service.stashDraft({...ref, text: 'draft'});
	const [citation] = f.service.get(ref).citations;
	const before = f.service.get(ref);
	f.service.holdProject(projectA);
	t.deepEqual(f.service.get(ref), before);
	const item = {id: citation.id, quote: 'alpha', comment: 'why'};
	t.true(f.service.consumeCitations(projectA, threadA, [item]));
	t.deepEqual(f.service.get(ref).citations, []);
	t.is(f.service.get(ref).stashes.length, 1);
});

test('clearThread removes its citations and stashes and leaves its siblings', t => {
	const f = fixture();
	const sibling = {projectId: projectA, threadId: threadB};
	const other = {projectId: projectB, threadId: threadC};
	for (const target of [ref, sibling, other]) {
		f.service.addCitation({...target, rowKey: 'message-1', quote: 'alpha'});
		f.service.stashDraft({...target, text: 'draft'});
	}
	f.service.clearThread(projectA, threadA);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.is(f.service.get(sibling).citations.length, 1);
	t.is(f.service.get(sibling).stashes.length, 1);
	t.is(f.service.get(other).citations.length, 1);
	t.is(f.service.get(other).stashes.length, 1);
});

test('clearProject removes every citation and stash in that project only', t => {
	const f = fixture();
	const sibling = {projectId: projectA, threadId: threadB};
	const other = {projectId: projectB, threadId: threadC};
	for (const target of [ref, sibling, other]) {
		f.service.addCitation({...target, rowKey: 'message-1', quote: 'alpha'});
		f.service.stashDraft({...target, text: 'draft'});
	}
	f.service.clearProject(projectA);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.deepEqual(f.service.get(sibling), withFollowUp(null));
	t.is(f.service.get(other).citations.length, 1);
	t.is(f.service.get(other).stashes.length, 1);
});

test('dispose clears every citation and stash, and the service keeps working', t => {
	const f = fixture();
	const other = {projectId: projectB, threadId: threadC};
	f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...other, text: 'draft'});
	const [citation] = f.service.get(ref).citations;
	f.service.dispose();
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.deepEqual(f.service.get(other), withFollowUp(null));
	t.false(
		f.service.canConsumeCitations(projectA, threadA, [
			{id: citation.id, quote: 'alpha'},
		]),
	);
	t.is(
		f.service.addCitation({...ref, rowKey: 'message-2', quote: 'after'})
			.citations.length,
		1,
	);
});

test('removing the last citation frees its thread for a new one', t => {
	const threadIds = Array.from(
		{length: MAX_COMPOSER_THREADS + 1},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	for (const threadId of threadIds.slice(0, MAX_COMPOSER_THREADS)) {
		f.service.addCitation({
			projectId: projectA,
			threadId,
			rowKey: 'message-1',
			quote: 'alpha',
		});
	}
	const extra = {
		projectId: projectA,
		threadId: threadIds[MAX_COMPOSER_THREADS],
	};
	refused(t, 'LIMIT', () => f.service.stashDraft({...extra, text: 'draft'}));
	const first = {projectId: projectA, threadId: threadIds[0]};
	const [citation] = f.service.get(first).citations;
	t.deepEqual(
		f.service.removeCitation({...first, citationId: citation.id}),
		withFollowUp(null),
	);
	t.is(f.service.stashDraft({...extra, text: 'draft'}).stashes.length, 1);
});

test('consuming the last citation frees its thread for a new one', t => {
	const threadIds = Array.from(
		{length: MAX_COMPOSER_THREADS + 1},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	for (const threadId of threadIds.slice(0, MAX_COMPOSER_THREADS)) {
		f.service.addCitation({
			projectId: projectA,
			threadId,
			rowKey: 'message-1',
			quote: 'alpha',
		});
	}
	const extra = {
		projectId: projectA,
		threadId: threadIds[MAX_COMPOSER_THREADS],
	};
	refused(t, 'LIMIT', () => f.service.stashDraft({...extra, text: 'draft'}));
	const first = {projectId: projectA, threadId: threadIds[0]};
	const [citation] = f.service.get(first).citations;
	t.true(
		f.service.consumeCitations(projectA, first.threadId, [
			{id: citation.id, quote: 'alpha'},
		]),
	);
	t.is(f.service.stashDraft({...extra, text: 'draft'}).stashes.length, 1);
});

test('popping the last stash frees its thread for a new one', t => {
	const threadIds = Array.from(
		{length: MAX_COMPOSER_THREADS + 1},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	for (const threadId of threadIds.slice(0, MAX_COMPOSER_THREADS)) {
		f.service.stashDraft({projectId: projectA, threadId, text: 'draft'});
	}
	const extra = {
		projectId: projectA,
		threadId: threadIds[MAX_COMPOSER_THREADS],
	};
	refused(t, 'LIMIT', () =>
		f.service.addCitation({...extra, rowKey: 'message-1', quote: 'alpha'}),
	);
	const first = {projectId: projectA, threadId: threadIds[0]};
	const [stash] = f.service.get(first).stashes;
	t.true(f.service.popStash({...first, stashId: stash.id}).restored);
	t.is(
		f.service.addCitation({...extra, rowKey: 'message-1', quote: 'alpha'})
			.citations.length,
		1,
	);
});

test('stashed drafts count their UTF-8 bytes toward the shared cap', t => {
	const threadIds = Array.from({length: 64}, (_, index) => `thread-${index}`);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	const stash = (index: number) =>
		f.service.stashDraft({
			projectId: projectA,
			threadId: threadIds[index],
			text: emoji,
		});
	const [sample] = stash(0).stashes;
	const bytesEach =
		Buffer.byteLength(sample.text) + Buffer.byteLength(sample.preview);
	// Counting characters instead of bytes would fit about twice as many.
	const fits = Math.floor(MAX_COMPOSER_BYTES / bytesEach);
	for (let index = 1; index < fits; index++) stash(index);
	refused(t, 'LIMIT', () => stash(fits));
	t.deepEqual(
		f.service.get({projectId: projectA, threadId: threadIds[fits]}),
		withFollowUp(null),
	);
});

test('citation bytes count exactly toward the shared cap, with follow-ups', t => {
	// A passage of 8,000 UTF-8 bytes and a one-byte row key make 8,001 bytes.
	const passage = emoji.slice(0, MAX_CITATION_QUOTE_LENGTH);
	const bytesEach = 1 + Buffer.byteLength(passage);
	const perThread = MAX_CITATIONS_PER_THREAD * bytesEach;
	const full = Math.floor(MAX_COMPOSER_BYTES / perThread);
	const partial = Math.floor(
		(MAX_COMPOSER_BYTES - full * perThread) / bytesEach,
	);
	const left = MAX_COMPOSER_BYTES - full * perThread - partial * bytesEach;
	t.true(left >= 2);
	const threadIds = Array.from(
		{length: full + 2},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	const add = (index: number, count: number) => {
		for (let added = 0; added < count; added++) {
			f.service.addCitation({
				projectId: projectA,
				threadId: threadIds[index],
				rowKey: 'r',
				quote: passage,
			});
		}
	};
	for (let index = 0; index < full; index++) {
		add(index, MAX_CITATIONS_PER_THREAD);
	}
	add(full, partial);
	// The last bytes fit exactly, and one more byte is refused.
	const last = {projectId: projectA, threadId: threadIds[full]};
	t.is(
		f.service.addCitation({...last, rowKey: 'r', quote: 'x'.repeat(left - 1)})
			.citations.length,
		partial + 1,
	);
	refused(t, 'LIMIT', () =>
		f.service.addCitation({...last, rowKey: 'r', quote: 'x'}),
	);
	refused(t, 'LIMIT', () =>
		f.service.queueFollowUp({
			projectId: projectA,
			threadId: threadIds[full + 1],
			text: 'x',
		}),
	);
});
