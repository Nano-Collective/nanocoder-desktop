import test, {type ExecutionContext} from 'ava';
import {
	type ComposerStateOptions,
	createComposerStateService,
} from '@/main/composer/composer-state';
import {createMarkdownQuoteMatcher} from '@/main/composer/markdown-text';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ClaimFollowUpResult,
	type ComposerThreadState,
	collectAssistantMessages,
	createAssistantMessageCollector,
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
import type {TurnEvent} from '@/shared/ipc';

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

const defaultAssistantMessage = [
	'  first line\n\tsecond line  ',
	'alpha beta first second fine after quote quoted context one too many',
	...Array.from({length: 12}, (_, index) => `passage ${index}`),
	'x'.repeat(MAX_CITATION_QUOTE_LENGTH),
	emoji,
].join('\n');

// Capacity tests reuse the same reply across hundreds of citations. Project it
// once so the coverage run exercises composer limits without redoing Markdown.
const defaultAssistantMatcher = createMarkdownQuoteMatcher(
	defaultAssistantMessage,
);
const markdownQuoteHost = {
	matches: async ({markdown, quote}: {markdown: string; quote: string}) =>
		(markdown === defaultAssistantMessage
			? defaultAssistantMatcher
			: createMarkdownQuoteMatcher(markdown)
		).matchesAsync(quote),
	clearThread: () => {},
	clearProject: () => {},
	dispose: () => {},
};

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
		markdownQuoteHost,
		hasThread: (projectId, threadId) => known.has(keyOf(projectId, threadId)),
		isThreadMutable: (projectId, threadId) =>
			!viewOnly.has(keyOf(projectId, threadId)),
		activeTurnId: (projectId, threadId) =>
			runs.get(keyOf(projectId, threadId))?.turnId ?? null,
		isProjectBusy: (projectId, excludeThreadId) =>
			[...runs.values()].some(
				run => run.projectId === projectId && run.threadId !== excludeThreadId,
			),
		getAssistantMessage: () => defaultAssistantMessage,
	};
	const service = createComposerStateService(options);
	return {
		service,
		consumeClaim(
			projectId: string,
			threadId: string,
			claim: {token: string; mode: 'auto' | 'manual'},
			text: string,
			admittingTurnId?: string,
		): boolean {
			const reserved = service.reserveFollowUpClaim(
				projectId,
				threadId,
				claim,
				text,
				admittingTurnId,
			);
			if (!reserved) return false;
			service.commitFollowUpReservation(reserved.reservation);
			return true;
		},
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

async function refused(
	t: ExecutionContext,
	code: IpcFailure['code'],
	work: () => unknown | Promise<unknown>,
) {
	let error: unknown;
	try {
		await work();
	} catch (caught) {
		error = caught;
	}
	t.true(error instanceof IpcFailure);
	t.is((error as IpcFailure | undefined)?.code, code);
}

test('the citation and stash limits are the ones set for issue #73', async t => {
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

test('get reports no follow-up until one is queued', async t => {
	const {service} = fixture();
	t.deepEqual(service.get(ref), withFollowUp(null));
});

test('a held follow-up requires a fresh manual claim after an automatic claim', async t => {
	const text = 'wait for a fresh manual claim';
	const f = endedFollowUp(text);
	const {service} = f;
	const auto = service.claimFollowUp({...ref, mode: 'auto'});
	if (!auto.claimed) return t.fail('Expected an automatic claim');
	service.holdFollowUp(ref);
	const manual = service.claimFollowUp({...ref, mode: 'manual'});
	if (!manual.claimed) return t.fail('Expected a manual claim');
	t.not(auto.claimToken, manual.claimToken);
	const consume = (token: string, mode: 'auto' | 'manual') =>
		f.consumeClaim(projectA, threadA, {token, mode}, text);
	t.false(consume(auto.claimToken, 'manual'));
	t.false(consume(manual.claimToken, 'auto'));
	t.true(consume(manual.claimToken, 'manual'));
});

test('queueFollowUp stores trimmed text as armed while its own turn runs', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	const state = f.service.queueFollowUp({...ref, text: '  next step\n'});
	t.deepEqual(state, withFollowUp({text: 'next step', status: 'armed'}));
	t.deepEqual(f.service.get(ref), state);
});

test('queueFollowUp stores a held follow-up when no turn is running', async t => {
	const {service} = fixture();
	t.deepEqual(
		service.queueFollowUp({...ref, text: 'next step'}),
		withFollowUp({text: 'next step', status: 'held'}),
	);
});

test('a new follow-up replaces the previous one for the same thread', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'first'});
	t.deepEqual(
		f.service.queueFollowUp({...ref, text: 'second'}),
		withFollowUp({text: 'second', status: 'armed'}),
	);
});

test('unknown threads are refused with NOT_FOUND and store nothing', async t => {
	const {service} = fixture();
	const unknown = {projectId: projectB, threadId: threadA};
	await refused(t, 'NOT_FOUND', () =>
		service.queueFollowUp({...unknown, text: 'next step'}),
	);
	await refused(t, 'NOT_FOUND', () =>
		service.claimFollowUp({...unknown, mode: 'manual'}),
	);
	t.deepEqual(service.get(unknown), withFollowUp(null));
});

test('a view-only thread is refused with DENIED and keeps its follow-up', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'kept'});
	f.makeViewOnly(projectA, threadA);
	await refused(t, 'DENIED', () =>
		f.service.queueFollowUp({...ref, text: 'new'}),
	);
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'kept', status: 'armed'}),
	);
});

test('a view-only thread cannot release its follow-up, but the user can discard it', async t => {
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

test('empty or whitespace-only follow-ups are refused with VALIDATION', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	for (const text of ['', ' ', '\n\t  ']) {
		await refused(t, 'VALIDATION', () =>
			f.service.queueFollowUp({...ref, text}),
		);
	}
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('follow-ups over the limit after trimming are refused, never truncated', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	const tooLong = 'x'.repeat(MAX_FOLLOW_UP_LENGTH + 1);
	await refused(t, 'LIMIT', () =>
		f.service.queueFollowUp({...ref, text: tooLong}),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	const padded = `  ${'x'.repeat(MAX_FOLLOW_UP_LENGTH)}  `;
	t.is(
		f.service.queueFollowUp({...ref, text: padded}).followUp?.text,
		'x'.repeat(MAX_FOLLOW_UP_LENGTH),
	);
});

test('a thread cannot queue while another thread in its project runs (CHAT-17)', async t => {
	const f = fixture();
	f.start(projectA, threadB, 'turn-b');
	await refused(t, 'BUSY', () =>
		f.service.queueFollowUp({...ref, text: 'next step'}),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('a running turn in another project does not block a follow-up', async t => {
	const f = fixture();
	f.start(projectB, threadC, 'turn-c');
	f.start(projectA, threadA, 'turn-1');
	t.deepEqual(
		f.service.queueFollowUp({...ref, text: 'next step'}),
		withFollowUp({text: 'next step', status: 'armed'}),
	);
});

test('follow-ups are keyed by project as well as thread', async t => {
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

test('no more than 128 threads hold a follow-up at once', async t => {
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
	await refused(t, 'LIMIT', () =>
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

test('stored follow-ups are capped by UTF-8 bytes across threads', async t => {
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
	await refused(t, 'LIMIT', () =>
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

test('the byte cap is inclusive, and a replacement counts only its size change', async t => {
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
	await refused(t, 'LIMIT', () => queue(fits + 2, 'w'));
	t.deepEqual(
		f.service.get({projectId: projectA, threadId: `thread-${fits + 2}`}),
		withFollowUp(null),
	);
});

test('an auto claim returns a token and preserves the follow-up until consumed at admission', async t => {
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
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'different text',
		),
	);
	t.true(
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.false(
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
});

test('an auto claim waits for a natural end even when the project looks idle', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.end(projectA, threadA);
	t.deepEqual(f.service.claimFollowUp({...ref, mode: 'auto'}), {
		claimed: false,
		state: withFollowUp({text: 'next step', status: 'armed'}),
	});
});

test('a turn waiting for approval keeps its follow-up in both modes', async t => {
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

test('claims wait while any thread in the project runs', async t => {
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
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('a manual claim releases an armed follow-up only once the project is idle', async t => {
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
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('an interrupted turn holds its follow-up, so only a manual claim releases it', async t => {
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
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('an interruption only holds an armed follow-up for the same turn', async t => {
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

test('a natural end for another turn does not arm an auto claim', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-0');
	f.end(projectA, threadA);
	t.false(f.service.claimFollowUp({...ref, mode: 'auto'}).claimed);
});

test('a replacement follow-up is bound to the turn running when it was queued', async t => {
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
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'auto'},
			'second',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('an auto claim consumed once prevents a later manual claim', async t => {
	const f = endedFollowUp('next step');
	const autoClaim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(autoClaim.claimed);
	if (!autoClaim.claimed) return;
	t.true(
		f.consumeClaim(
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

test('a manual claim consumed once prevents a later auto claim', async t => {
	const f = endedFollowUp('next step');
	const manualClaim = f.service.claimFollowUp({...ref, mode: 'manual'});
	t.true(manualClaim.claimed);
	if (!manualClaim.claimed) return;
	t.true(
		f.consumeClaim(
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

test('duplicate auto claim tokens can only be consumed once', async t => {
	const f = endedFollowUp('next step');
	const first = f.service.claimFollowUp({...ref, mode: 'auto'});
	const second = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(first.claimed);
	t.true(second.claimed);
	if (!first.claimed || !second.claimed) return;
	t.true(
		f.consumeClaim(
			projectA,
			threadA,
			{token: first.claimToken, mode: 'auto'},
			'next step',
		),
	);
	t.false(
		f.consumeClaim(
			projectA,
			threadA,
			{token: second.claimToken, mode: 'auto'},
			'next step',
		),
	);
});

test('holdFollowUp and onTurnStarted hold a stale armed follow-up so it cannot auto-send later', async t => {
	const f = endedFollowUp('next step');
	const claim = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.deepEqual(
		f.service.holdFollowUp(ref),
		withFollowUp({text: 'next step', status: 'held'}),
	);
	t.false(
		f.consumeClaim(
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

test('claims without a follow-up release nothing in either mode', async t => {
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

test('a reload after a natural end holds the follow-up for a manual claim only', async t => {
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
		f.consumeClaim(
			projectA,
			threadA,
			{token: claim.claimToken, mode: 'manual'},
			'next step',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('a natural end reported after a reload does not arm a held follow-up', async t => {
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

test('holdProject and holdAll keep the text and only change armed follow-ups', async t => {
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

test('clearFollowUp removes the follow-up and can be repeated', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	t.deepEqual(f.service.clearFollowUp(ref), withFollowUp(null));
	t.deepEqual(f.service.clearFollowUp(ref), withFollowUp(null));
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('clearThread and clearProject remove only their own follow-ups', async t => {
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

test('dispose clears every follow-up', async t => {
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

test('turn events for unknown threads are ignored', async t => {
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

test('addCitation keeps the passage exactly and returns it with an id', async t => {
	const {service} = fixture();
	const quote = '  first line\n\tsecond line  ';
	const state = await service.addCitation({...ref, rowKey: 'message-1', quote});
	t.deepEqual(state.followUp, null);
	t.is(state.citations.length, 1);
	const [citation] = state.citations;
	t.regex(citation.id, uuid);
	t.deepEqual(citation, {id: citation.id, rowKey: 'message-1', quote});
	t.deepEqual(service.get(ref), state);
});

test('a citation comment is trimmed, and a blank one is stored as none', async t => {
	const {service} = fixture();
	await service.addCitation({
		...ref,
		rowKey: 'message-1',
		quote: 'alpha',
		comment: '  why this  ',
	});
	const state = await service.addCitation({
		...ref,
		rowKey: 'message-2',
		quote: 'beta',
		comment: ' \t ',
	});
	const [withComment, blank] = state.citations;
	t.is(withComment.comment, 'why this');
	t.false('comment' in blank);
	t.deepEqual(blank, {id: blank.id, rowKey: 'message-2', quote: 'beta'});
});

test('a citation needs a message and a non-blank passage', async t => {
	const {service} = fixture();
	for (const input of [
		{rowKey: '', quote: 'passage'},
		{rowKey: '  ', quote: 'passage'},
		{rowKey: 'message-1', quote: ''},
		{rowKey: 'message-1', quote: ' \n\t '},
	]) {
		await refused(t, 'VALIDATION', () =>
			service.addCitation({...ref, ...input}),
		);
	}
	t.deepEqual(service.get(ref), withFollowUp(null));
});

test('a passage or comment over its limit is refused with LIMIT, never cut', async t => {
	const {service} = fixture();
	await refused(t, 'LIMIT', () =>
		service.addCitation({
			...ref,
			rowKey: 'message-1',
			quote: 'x'.repeat(MAX_CITATION_QUOTE_LENGTH + 1),
		}),
	);
	await refused(t, 'LIMIT', () =>
		service.addCitation({
			...ref,
			rowKey: 'message-1',
			quote: 'quote',
			comment: 'x'.repeat(MAX_CITATION_COMMENT_LENGTH + 1),
		}),
	);
	t.deepEqual(service.get(ref), withFollowUp(null));
	// The comment is measured after trimming, so padding does not count.
	const [citation] = (
		await service.addCitation({
			...ref,
			rowKey: 'message-1',
			quote: 'x'.repeat(MAX_CITATION_QUOTE_LENGTH),
			comment: `  ${'y'.repeat(MAX_CITATION_COMMENT_LENGTH)}  `,
		})
	).citations;
	t.is(citation.quote.length, MAX_CITATION_QUOTE_LENGTH);
	t.is(citation.comment, 'y'.repeat(MAX_CITATION_COMMENT_LENGTH));
});

test('a thread holds at most 10 citations, and the 11th is refused', async t => {
	const f = fixture();
	for (let index = 0; index < MAX_CITATIONS_PER_THREAD; index++) {
		await f.service.addCitation({
			...ref,
			rowKey: `message-${index}`,
			quote: `passage ${index}`,
		});
	}
	const full = f.service.get(ref);
	t.is(full.citations.length, MAX_CITATIONS_PER_THREAD);
	await refused(t, 'LIMIT', () =>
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
		(
			await f.service.addCitation({
				...sibling,
				rowKey: 'message-1',
				quote: 'fine',
			})
		).citations.length,
		1,
	);
});

test('removeCitation drops only the named citation, and unknown ids change nothing', async t => {
	const f = fixture();
	await f.service.addCitation({...ref, rowKey: 'message-1', quote: 'first'});
	await f.service.addCitation({...ref, rowKey: 'message-2', quote: 'second'});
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

test('citations and stashes are kept per project and thread', async t => {
	const f = fixture([
		[projectA, threadA],
		[projectA, threadB],
		[projectB, threadA],
	]);
	await f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...ref, text: 'alpha draft'});
	const [citation] = f.service.get(ref).citations;
	const [stash] = f.service.get(ref).stashes;
	const sibling = {projectId: projectA, threadId: threadB};
	const otherProject = {projectId: projectB, threadId: threadA};
	t.deepEqual(f.service.get(sibling), withFollowUp(null));
	t.deepEqual(f.service.get(otherProject), withFollowUp(null));
	t.is(
		f.service.resolveCitations(sibling.projectId, sibling.threadId, [
			citation.id,
		]),
		null,
	);
	t.is(
		f.service.reserveCitations(otherProject.projectId, otherProject.threadId, [
			citation.id,
		]),
		null,
	);
	t.false(f.service.claimStash({...sibling, stashId: stash.id}).claimed);
	t.is(f.service.get(ref).citations.length, 1);
	t.is(f.service.get(ref).stashes.length, 1);
});

test('citations resolve and reserve by exact id list, all or nothing', async t => {
	const f = fixture();
	await f.service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'alpha',
		comment: 'keep this',
	});
	await f.service.addCitation({...ref, rowKey: 'assistant:1', quote: 'beta'});
	const [withComment, plain] = f.service.get(ref).citations;
	const exact = [withComment.id, plain.id];
	const badLists = [
		[unknownId],
		[withComment.id, withComment.id],
		[withComment.id, unknownId],
	];
	for (const ids of badLists) {
		t.is(f.service.resolveCitations(projectA, threadA, ids), null);
		t.is(f.service.reserveCitations(projectA, threadA, ids), null);
	}
	t.is(f.service.get(ref).citations.length, 2);
	t.deepEqual(f.service.resolveCitations(projectA, threadA, exact), [
		withComment,
		plain,
	]);
	const reservation = f.service.reserveCitations(projectA, threadA, exact);
	t.truthy(reservation);
	if (!reservation) return;
	// Reserved citations cannot be reserved again until released.
	t.is(f.service.reserveCitations(projectA, threadA, [withComment.id]), null);
	// Releasing restores them for a later retry.
	f.service.releaseCitationReservation(reservation);
	const retry = f.service.reserveCitations(projectA, threadA, [withComment.id]);
	t.truthy(retry);
	if (!retry) return;
	f.service.commitCitationReservation(retry);
	t.deepEqual(f.service.get(ref).citations, [plain]);
	t.is(f.service.reserveCitations(projectA, threadA, [withComment.id]), null);
});

test('an empty citation id list resolves and reserves nothing', async t => {
	const f = fixture();
	await f.service.addCitation({...ref, rowKey: 'assistant:0', quote: 'alpha'});
	const before = f.service.get(ref);
	t.deepEqual(f.service.resolveCitations(projectA, threadA, []), []);
	const reservation = f.service.reserveCitations(projectA, threadA, []);
	t.truthy(reservation);
	if (!reservation) return;
	f.service.commitCitationReservation(reservation);
	t.deepEqual(f.service.get(ref), before);
});

test('a view-only thread cannot reserve its citations, but the user can discard them', async t => {
	const f = fixture();
	await f.service.addCitation({...ref, rowKey: 'assistant:0', quote: 'alpha'});
	const [citation] = f.service.get(ref).citations;
	f.makeViewOnly(projectA, threadA);
	t.is(f.service.resolveCitations(projectA, threadA, [citation.id]), null);
	t.is(f.service.reserveCitations(projectA, threadA, [citation.id]), null);
	t.deepEqual(f.service.get(ref).citations, [citation]);
	t.deepEqual(
		f.service.removeCitation({...ref, citationId: citation.id}),
		withFollowUp(null),
	);
});

test('citations reject multiline comments and forged provenance when transcript lookup is wired', async t => {
	const messages = new Map<string, string>([
		['assistant:0', 'Use **exponential** backoff\nwith a configurable cap.'],
	]);
	const service = createComposerStateService({
		markdownQuoteHost,
		hasThread: () => true,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: (_projectId, _threadId, rowKey) =>
			messages.get(rowKey),
	});
	await refused(t, 'VALIDATION', () =>
		service.addCitation({
			...ref,
			rowKey: 'assistant:0',
			quote: 'backoff',
			comment: 'line 1\nline 2',
		}),
	);
	await refused(t, 'NOT_FOUND', () =>
		service.addCitation({
			...ref,
			rowKey: 'assistant:99',
			quote: 'backoff',
		}),
	);
	await refused(t, 'VALIDATION', () =>
		service.addCitation({
			...ref,
			rowKey: 'assistant:0',
			quote: 'forged text never said by assistant',
		}),
	);
	const state = await service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'exponential backoff',
		comment: 'keep it bounded',
	});
	t.is(state.citations.length, 1);
	t.is(state.citations[0].quote, 'exponential backoff');
});

test('queueing a follow-up binds attached citations and exposes them through claim and consume', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	await f.service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'quoted context',
		comment: 'check this',
	});
	const queued = f.service.queueFollowUp({...ref, text: 'follow-up text'});
	t.deepEqual(queued.citations, []);
	t.deepEqual(queued.followUp, {
		text: 'follow-up text',
		status: 'armed',
		citationCount: 1,
	});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	const claimed = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claimed.claimed);
	if (!claimed.claimed) return;
	const bound = f.service.getFollowUpCitations(
		projectA,
		threadA,
		{token: claimed.claimToken, mode: 'auto'},
		'follow-up text',
	);
	t.is(bound?.length, 1);
	t.is(bound?.[0].quote, 'quoted context');
	t.is(bound?.[0].comment, 'check this');
	t.true(
		f.consumeClaim(
			projectA,
			threadA,
			{token: claimed.claimToken, mode: 'auto'},
			'follow-up text',
			'turn-2',
		),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('stash snapshots expose only id and preview, newest first; claims return full text', async t => {
	const f = fixture();
	f.service.stashDraft({...ref, text: '  first draft\n'});
	const state = f.service.stashDraft({...ref, text: 'second draft'});
	t.deepEqual(
		state.stashes.map(stash => Object.keys(stash).sort()),
		[
			['id', 'preview'],
			['id', 'preview'],
		],
	);
	t.deepEqual(
		state.stashes.map(stash => stash.preview),
		['second draft', 'first draft'],
	);
	const claim = f.service.claimStash({...ref, stashId: state.stashes[1].id});
	t.true(claim.claimed);
	if (claim.claimed) t.is(claim.text, '  first draft\n');
	t.deepEqual(f.service.get(ref), state);
});

test('a stash preview is the first non-empty line, collapsed and cut to 80 characters', async t => {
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

test('a blank draft is refused with VALIDATION and an over-long draft with LIMIT', async t => {
	const f = fixture();
	for (const text of ['', ' ', '\n\t  ']) {
		await refused(t, 'VALIDATION', () => f.service.stashDraft({...ref, text}));
	}
	await refused(t, 'LIMIT', () =>
		f.service.stashDraft({...ref, text: 'x'.repeat(MAX_STASH_LENGTH + 1)}),
	);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	const longest = 'x'.repeat(MAX_STASH_LENGTH);
	const [stash] = f.service.stashDraft({...ref, text: longest}).stashes;
	t.is(stash.preview, 'x'.repeat(MAX_STASH_PREVIEW_LENGTH - 1) + '…');
});

test('a thread holds at most 10 stashed drafts, and the 11th is refused', async t => {
	const f = fixture();
	for (let index = 0; index < MAX_STASHES_PER_THREAD; index++) {
		f.service.stashDraft({...ref, text: `draft ${index}`});
	}
	const full = f.service.get(ref);
	t.is(full.stashes.length, MAX_STASHES_PER_THREAD);
	await refused(t, 'LIMIT', () =>
		f.service.stashDraft({...ref, text: 'one too many'}),
	);
	t.deepEqual(f.service.get(ref), full);
});

test('claimStash keeps the stash until consumeStash confirms with the matching token', async t => {
	const f = fixture();
	f.service.stashDraft({...ref, text: 'older draft'});
	f.service.stashDraft({...ref, text: 'newer draft'});
	const [newer, older] = f.service.get(ref).stashes;
	const claim = f.service.claimStash({...ref, stashId: older.id});
	t.true(claim.claimed);
	if (!claim.claimed) return;
	t.is(claim.stashId, older.id);
	t.is(claim.text, 'older draft');
	t.regex(claim.claimToken, uuid);
	// Claiming does not remove the stash yet.
	t.deepEqual(f.service.get(ref).stashes, [newer, older]);
	// A wrong token leaves the stash intact.
	t.deepEqual(
		f.service.consumeStash({...ref, stashId: older.id, claimToken: unknownId})
			.stashes,
		[newer, older],
	);
	// Confirming with the exact token removes only that stash.
	t.deepEqual(
		f.service.consumeStash({
			...ref,
			stashId: older.id,
			claimToken: claim.claimToken,
		}),
		{followUp: null, citations: [], stashes: [newer]},
	);
	t.deepEqual(f.service.get(ref).stashes, [newer]);
});

test('claimStash without an id claims only when exactly one stash is stored', async t => {
	const f = fixture();
	t.deepEqual(f.service.claimStash(ref), {
		claimed: false,
		state: withFollowUp(null),
	});
	f.service.stashDraft({...ref, text: 'one'});
	f.service.stashDraft({...ref, text: 'two'});
	t.false(f.service.claimStash(ref).claimed);
	t.is(f.service.get(ref).stashes.length, 2);
	const [two, one] = f.service.get(ref).stashes;
	const twoClaim = f.service.claimStash({...ref, stashId: two.id});
	t.true(twoClaim.claimed);
	if (!twoClaim.claimed) return;
	f.service.consumeStash({
		...ref,
		stashId: twoClaim.stashId,
		claimToken: twoClaim.claimToken,
	});
	const oneClaim = f.service.claimStash(ref);
	t.true(oneClaim.claimed);
	if (!oneClaim.claimed) return;
	t.is(oneClaim.stashId, one.id);
	t.is(oneClaim.text, 'one');
	f.service.consumeStash({
		...ref,
		stashId: oneClaim.stashId,
		claimToken: oneClaim.claimToken,
	});
	t.deepEqual(f.service.claimStash(ref), {
		claimed: false,
		state: withFollowUp(null),
	});
});

test('claimStash with an unknown id claims nothing, and a consumed stash is gone', async t => {
	const f = fixture();
	const state = f.service.stashDraft({...ref, text: 'draft'});
	const [draft] = state.stashes;
	t.deepEqual(f.service.claimStash({...ref, stashId: unknownId}), {
		claimed: false,
		state,
	});
	const first = f.service.claimStash({...ref, stashId: draft.id});
	t.true(first.claimed);
	if (!first.claimed) return;
	// Re-claiming rotates the token, invalidating the older token.
	const second = f.service.claimStash({...ref, stashId: draft.id});
	t.true(second.claimed);
	if (!second.claimed) return;
	t.not(first.claimToken, second.claimToken);
	t.is(
		f.service.consumeStash({
			...ref,
			stashId: draft.id,
			claimToken: first.claimToken,
		}).stashes.length,
		1,
	);
	t.deepEqual(
		f.service.consumeStash({
			...ref,
			stashId: draft.id,
			claimToken: second.claimToken,
		}),
		withFollowUp(null),
	);
	t.deepEqual(f.service.claimStash({...ref, stashId: draft.id}), {
		claimed: false,
		state: withFollowUp(null),
	});
});

test('citation and stash changes are refused for unknown or view-only threads', async t => {
	const f = fixture();
	const unknown = {projectId: projectB, threadId: threadA};
	await refused(t, 'NOT_FOUND', () =>
		f.service.addCitation({...unknown, rowKey: 'message-1', quote: 'alpha'}),
	);
	await refused(t, 'NOT_FOUND', () =>
		f.service.stashDraft({...unknown, text: 'draft'}),
	);
	await refused(t, 'NOT_FOUND', () =>
		f.service.claimStash({...unknown, stashId: unknownId}),
	);
	await refused(t, 'NOT_FOUND', () =>
		f.service.consumeStash({
			...unknown,
			stashId: unknownId,
			claimToken: unknownId,
		}),
	);
	await f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...ref, text: 'draft'});
	f.makeViewOnly(projectA, threadA);
	await refused(t, 'DENIED', () =>
		f.service.addCitation({...ref, rowKey: 'message-2', quote: 'beta'}),
	);
	await refused(t, 'DENIED', () =>
		f.service.stashDraft({...ref, text: 'more'}),
	);
	await refused(t, 'DENIED', () => f.service.claimStash(ref));
	await refused(t, 'DENIED', () =>
		f.service.consumeStash({
			...ref,
			stashId: unknownId,
			claimToken: unknownId,
		}),
	);
	t.is(f.service.get(ref).citations.length, 1);
	t.is(f.service.get(ref).stashes.length, 1);
});

test('holds and turn events never drop citations or stashes', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	await f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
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

test('a reload keeps citations and stashes, which stay usable afterwards', async t => {
	const f = fixture();
	await f.service.addCitation({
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
	const reservation = f.service.reserveCitations(projectA, threadA, [
		citation.id,
	]);
	t.truthy(reservation);
	if (!reservation) return;
	f.service.commitCitationReservation(reservation);
	t.deepEqual(f.service.get(ref).citations, []);
	t.is(f.service.get(ref).stashes.length, 1);
});

test('clearThread removes its citations and stashes and leaves its siblings', async t => {
	const f = fixture();
	const sibling = {projectId: projectA, threadId: threadB};
	const other = {projectId: projectB, threadId: threadC};
	for (const target of [ref, sibling, other]) {
		await f.service.addCitation({
			...target,
			rowKey: 'message-1',
			quote: 'alpha',
		});
		f.service.stashDraft({...target, text: 'draft'});
	}
	f.service.clearThread(projectA, threadA);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.is(f.service.get(sibling).citations.length, 1);
	t.is(f.service.get(sibling).stashes.length, 1);
	t.is(f.service.get(other).citations.length, 1);
	t.is(f.service.get(other).stashes.length, 1);
});

test('clearProject removes every citation and stash in that project only', async t => {
	const f = fixture();
	const sibling = {projectId: projectA, threadId: threadB};
	const other = {projectId: projectB, threadId: threadC};
	for (const target of [ref, sibling, other]) {
		await f.service.addCitation({
			...target,
			rowKey: 'message-1',
			quote: 'alpha',
		});
		f.service.stashDraft({...target, text: 'draft'});
	}
	f.service.clearProject(projectA);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.deepEqual(f.service.get(sibling), withFollowUp(null));
	t.is(f.service.get(other).citations.length, 1);
	t.is(f.service.get(other).stashes.length, 1);
});

test('dispose clears every citation and stash, and the service keeps working', async t => {
	const f = fixture();
	const other = {projectId: projectB, threadId: threadC};
	await f.service.addCitation({...ref, rowKey: 'message-1', quote: 'alpha'});
	f.service.stashDraft({...other, text: 'draft'});
	const [citation] = f.service.get(ref).citations;
	f.service.dispose();
	t.deepEqual(f.service.get(ref), withFollowUp(null));
	t.deepEqual(f.service.get(other), withFollowUp(null));
	t.is(f.service.resolveCitations(projectA, threadA, [citation.id]), null);
	t.is(
		(await f.service.addCitation({...ref, rowKey: 'message-2', quote: 'after'}))
			.citations.length,
		1,
	);
});

test('removing the last citation frees its thread for a new one', async t => {
	const threadIds = Array.from(
		{length: MAX_COMPOSER_THREADS + 1},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	for (const threadId of threadIds.slice(0, MAX_COMPOSER_THREADS)) {
		await f.service.addCitation({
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
	await refused(t, 'LIMIT', () =>
		f.service.stashDraft({...extra, text: 'draft'}),
	);
	const first = {projectId: projectA, threadId: threadIds[0]};
	const [citation] = f.service.get(first).citations;
	t.deepEqual(
		f.service.removeCitation({...first, citationId: citation.id}),
		withFollowUp(null),
	);
	t.is(f.service.stashDraft({...extra, text: 'draft'}).stashes.length, 1);
});

test('consuming the last citation frees its thread for a new one', async t => {
	const threadIds = Array.from(
		{length: MAX_COMPOSER_THREADS + 1},
		(_, index) => `thread-${index}`,
	);
	const f = fixture(
		threadIds.map((threadId): [string, string] => [projectA, threadId]),
	);
	for (const threadId of threadIds.slice(0, MAX_COMPOSER_THREADS)) {
		await f.service.addCitation({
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
	await refused(t, 'LIMIT', () =>
		f.service.stashDraft({...extra, text: 'draft'}),
	);
	const first = {projectId: projectA, threadId: threadIds[0]};
	const [citation] = f.service.get(first).citations;
	const reservation = f.service.reserveCitations(projectA, first.threadId, [
		citation.id,
	]);
	t.truthy(reservation);
	if (!reservation) return;
	f.service.commitCitationReservation(reservation);
	t.is(f.service.stashDraft({...extra, text: 'draft'}).stashes.length, 1);
});

test('consuming the last stash frees its thread for a new one', async t => {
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
	await refused(t, 'LIMIT', () =>
		f.service.addCitation({...extra, rowKey: 'message-1', quote: 'alpha'}),
	);
	const first = {projectId: projectA, threadId: threadIds[0]};
	const [stash] = f.service.get(first).stashes;
	const claimed = f.service.claimStash({...first, stashId: stash.id});
	t.true(claimed.claimed);
	if (!claimed.claimed) return;
	f.service.consumeStash({
		...first,
		stashId: claimed.stashId,
		claimToken: claimed.claimToken,
	});
	t.is(
		(
			await f.service.addCitation({
				...extra,
				rowKey: 'message-1',
				quote: 'alpha',
			})
		).citations.length,
		1,
	);
});

test('stashed drafts count their UTF-8 bytes toward the shared cap', async t => {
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
		Buffer.byteLength(emoji) + Buffer.byteLength(sample.preview);
	// Counting characters instead of bytes would fit about twice as many.
	const fits = Math.floor(MAX_COMPOSER_BYTES / bytesEach);
	for (let index = 1; index < fits; index++) stash(index);
	await refused(t, 'LIMIT', () => stash(fits));
	t.deepEqual(
		f.service.get({projectId: projectA, threadId: threadIds[fits]}),
		withFollowUp(null),
	);
});

test('citation bytes count exactly toward the shared cap, with follow-ups', async t => {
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
	const add = async (index: number, count: number) => {
		for (let added = 0; added < count; added++) {
			await f.service.addCitation({
				projectId: projectA,
				threadId: threadIds[index],
				rowKey: 'r',
				quote: passage,
			});
		}
	};
	for (let index = 0; index < full; index++) {
		await add(index, MAX_CITATIONS_PER_THREAD);
	}
	await add(full, partial);
	// The last bytes fit exactly, and one more byte is refused.
	const last = {projectId: projectA, threadId: threadIds[full]};
	t.is(
		(
			await f.service.addCitation({
				...last,
				rowKey: 'r',
				quote: 'x'.repeat(left - 1),
			})
		).citations.length,
		partial + 1,
	);
	await refused(t, 'LIMIT', () =>
		f.service.addCitation({...last, rowKey: 'r', quote: 'x'}),
	);
	await refused(t, 'LIMIT', () =>
		f.service.queueFollowUp({
			projectId: projectA,
			threadId: threadIds[full + 1],
			text: 'x',
		}),
	);
});

test('addCitation matches decoded Markdown HTML entities while still rejecting forged text (#73)', async t => {
	const service = createComposerStateService({
		markdownQuoteHost,
		hasThread: () => true,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: (_projectId, _threadId, rowKey) =>
			rowKey === 'assistant:0'
				? 'The value is &lt;10. See **foo_bar_baz** &amp; `raw &lt; code`.'
				: undefined,
	});
	const saved = await service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'The value is <10. See foo_bar_baz & raw &lt; code.',
	});
	t.is(saved.citations.length, 1);
	t.is(
		saved.citations[0].quote,
		'The value is <10. See foo_bar_baz & raw &lt; code.',
	);
	await refused(t, 'VALIDATION', () =>
		service.addCitation({
			...ref,
			rowKey: 'assistant:0',
			quote: 'The value is >10.',
		}),
	);
});

test('releasing a follow-up reservation restores it as held with its bound citations (#73)', async t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	await f.service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'quoted context',
		comment: 'keep bound',
	});
	f.service.queueFollowUp({...ref, text: 'follow-up text'});
	f.service.onTurnEndedNatural(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);

	const claimed = f.service.claimFollowUp({...ref, mode: 'auto'});
	t.true(claimed.claimed);
	if (!claimed.claimed) return;

	const reserved = f.service.reserveFollowUpClaim(
		projectA,
		threadA,
		{token: claimed.claimToken, mode: 'auto'},
		'follow-up text',
		'turn-2',
	);
	t.truthy(reserved);
	if (!reserved) return;
	t.is(reserved.citations.length, 1);
	t.deepEqual(f.service.get(ref), withFollowUp(null));

	f.service.releaseFollowUpReservation(reserved.reservation);
	t.deepEqual(
		f.service.get(ref),
		withFollowUp({text: 'follow-up text', status: 'held', citationCount: 1}),
	);

	// Releasing held it; manual claim still carries the bound citation.
	const manual = f.service.claimFollowUp({...ref, mode: 'manual'});
	t.true(manual.claimed);
	if (!manual.claimed) return;
	const retried = f.service.reserveFollowUpClaim(
		projectA,
		threadA,
		{token: manual.claimToken, mode: 'manual'},
		'follow-up text',
		'turn-3',
	);
	t.truthy(retried);
	if (!retried) return;
	t.is(retried.citations.length, 1);
	t.is(retried.citations[0].quote, 'quoted context');
	f.service.commitFollowUpReservation(retried.reservation);
	t.deepEqual(f.service.get(ref), withFollowUp(null));
});

test('citations match HTML5 named entities rendered by AgentMarkdown and reject hidden Markdown link destinations (#73)', async t => {
	const service = createComposerStateService({
		markdownQuoteHost,
		hasThread: () => true,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: (_projectId, _threadId, rowKey) =>
			rowKey === 'assistant:0'
				? 'Use &alpha; and &beta; here. Read [docs](https://example.com/internal-destination) or see ![architecture diagram](https://example.com/secret-diagram.png).'
				: undefined,
	});
	// HTML5 entities render as α and β in AgentMarkdown.
	const entityCited = await service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'Use α and β here.',
	});
	t.is(entityCited.citations.length, 1);
	t.is(entityCited.citations[0].quote, 'Use α and β here.');

	// Visible link label and rendered image placeholder are accepted.
	const labelCited = await service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'Read docs or see [image not loaded: architecture diagram].',
	});
	t.is(labelCited.citations.length, 2);

	// Hidden Markdown link destination and image URL are not visible in AgentMarkdown and are rejected.
	await t.throwsAsync(
		() =>
			service.addCitation({
				...ref,
				rowKey: 'assistant:0',
				quote: 'internal-destination',
			}),
		{instanceOf: IpcFailure, code: 'VALIDATION'},
	);
	await t.throwsAsync(
		() =>
			service.addCitation({
				...ref,
				rowKey: 'assistant:0',
				quote: 'secret-diagram.png',
			}),
		{instanceOf: IpcFailure, code: 'VALIDATION'},
	);
});

test('async citation validation rechecks assistant-row provenance after yielding (#73)', async t => {
	let assistantText = `${'Long visible assistant prose. '.repeat(30_000)}END-OF-ROW`;
	const service = createComposerStateService({
		markdownQuoteHost: {
			...markdownQuoteHost,
			matches: async () => {
				await new Promise<void>(resolve => setImmediate(resolve));
				await new Promise<void>(resolve => setImmediate(resolve));
				return true;
			},
		},
		hasThread: () => true,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: () => assistantText,
	});
	const pending = service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: 'END-OF-ROW',
	});
	setImmediate(() => {
		assistantText = 'The assistant row changed while validation was yielding.';
	});
	await t.throwsAsync(pending, {
		instanceOf: IpcFailure,
		code: 'VALIDATION',
	});
	t.deepEqual(service.get(ref).citations, []);
});

test('async citation validation delegates main-owned passage and scope to its matcher host (#73)', async t => {
	const requests: Array<{
		projectId: string;
		threadId: string;
		rowKey: string;
		markdown: string;
		quote: string;
	}> = [];
	const cleared: string[] = [];
	let disposed = false;
	const service = createComposerStateService({
		markdownQuoteHost: {
			matches: async request => {
				requests.push(request);
				return true;
			},
			clearThread: (projectId, threadId) =>
				cleared.push(`${projectId}:${threadId}`),
			clearProject: projectId => cleared.push(projectId),
			dispose: () => {
				disposed = true;
			},
		},
		hasThread: () => true,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: () => 'Visible assistant text',
	});
	const cited = await service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: '  Visible\nassistant text  ',
	});
	t.is(cited.citations.length, 1);
	t.deepEqual(requests, [
		{
			...ref,
			rowKey: 'assistant:0',
			markdown: 'Visible assistant text',
			quote: 'Visible assistant text',
		},
	]);
	service.clearThread(projectA, threadA);
	service.clearProject(projectA);
	service.dispose();
	t.deepEqual(cleared, [`${projectA}:${threadA}`, projectA]);
	t.true(disposed);
});

test('a direct send reservation still counts against the citation limit (#73)', async t => {
	const {service} = fixture();
	const citation = {...ref, rowKey: 'assistant:0', quote: 'quoted context'};
	for (let index = 0; index < MAX_CITATIONS_PER_THREAD; index++)
		await service.addCitation(citation);
	const ids = service.get(ref).citations.map(item => item.id);
	const reservation = service.reserveCitations(projectA, threadA, ids);
	if (!reservation) return t.fail('Expected a citation reservation');
	t.is(service.get(ref).citations.length, 0);
	await t.throwsAsync(service.addCitation(citation), {code: 'LIMIT'});
	service.releaseCitationReservation(reservation);
	t.deepEqual(
		service.get(ref).citations.map(item => item.id),
		ids,
	);
});

test('citations share AgentMarkdown block splitting for list-nested link references (#73)', async t => {
	const service = createComposerStateService({
		markdownQuoteHost,
		hasThread: () => true,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: (_projectId, _threadId, rowKey) =>
			rowKey === 'assistant:0'
				? '- [ref]: https://example.com/private\n\n[Visible label][ref]'
				: undefined,
	});
	// AgentMarkdown splits blocks here, so the second block renders literal "[Visible label][ref]".
	const cited = await service.addCitation({
		...ref,
		rowKey: 'assistant:0',
		quote: '[Visible label][ref]',
	});
	t.is(cited.citations.length, 1);
	t.is(cited.citations[0].quote, '[Visible label][ref]');
	await t.throwsAsync(
		() =>
			service.addCitation({
				...ref,
				rowKey: 'assistant:0',
				quote: 'private',
			}),
		{instanceOf: IpcFailure, code: 'VALIDATION'},
	);
});

test('collectAssistantMessages scales linearly on tool-heavy transcripts and preserves plan removal grouping (#73)', async t => {
	const events: TurnEvent[] = [
		{type: 'user', text: 'run many tools'},
		{type: 'text', text: 'first part '},
		{
			type: 'plan',
			id: 'p1',
			content: {
				kind: 'items',
				entries: [{content: 'step', priority: 'medium', status: 'in_progress'}],
			},
		},
		{type: 'plan', id: 'p1', content: null},
		{type: 'text', text: 'joined after plan removal'},
	];
	for (let index = 0; index < 25_000; index++) {
		events.push({
			type: 'tool',
			id: `tool-${index}`,
			title: `tool ${index}`,
			status: 'completed',
		});
	}
	events.push({type: 'text', text: 'after 25k tools'});

	const started = performance.now();
	const collected = collectAssistantMessages(events);
	const elapsedMs = performance.now() - started;

	t.is(collected.get('assistant:0'), 'first part joined after plan removal');
	t.is(collected.get('assistant:1'), 'after 25k tools');
	t.true(
		elapsedMs < 500,
		`Expected linear scan under 500ms, got ${elapsedMs.toFixed(1)}ms`,
	);

	// Incremental collector yields identical results when events arrive in chunks.
	const incremental = createAssistantMessageCollector();
	for (const event of events) incremental.push(event);
	t.deepEqual([...incremental.messages().entries()], [...collected.entries()]);
});
