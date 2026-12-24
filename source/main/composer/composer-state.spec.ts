import test, {type ExecutionContext} from 'ava';
import {
	type ComposerStateOptions,
	createComposerStateService,
} from '@/main/composer/composer-state';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ClaimFollowUpResult,
	type ComposerThreadState,
	MAX_STASHES_PER_THREAD,
} from '@/shared/composer';

const projectA = '11111111-1111-4111-8111-111111111111';
const projectB = '22222222-2222-4222-8222-222222222222';
const threadA = '33333333-3333-4333-8333-333333333333';
const threadB = '44444444-4444-4444-8444-444444444444';
const threadC = '55555555-5555-4555-8555-555555555555';
const ref = {projectId: projectA, threadId: threadA};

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
	const state = createComposerStateService(options);
	const consumeClaim = (
		...args: Parameters<typeof state.reserveFollowUpClaim>
	) => {
		const reserved = state.reserveFollowUpClaim(...args);
		if (!reserved) return false;
		state.commitFollowUpReservation(reserved.reservation);
		return true;
	};
	return {
		service: {
			...state,
			queueFollowUp(request: {
				projectId: string;
				threadId: string;
				text: string;
				turnId?: string;
			}) {
				const {projectId, threadId} = request;
				return state.queueFollowUp({
					...request,
					turnId:
						request.turnId ??
						options.activeTurnId(projectId, threadId) ??
						'last-turn',
				});
			},
		},
		consumeClaim,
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

test('CHAT-22 only full quit discards held follow-ups and stashes, while a window close loses the live draft', t => {
	const {service} = fixture();
	const empty = {drafts: false, followUps: false};
	t.deepEqual(service.unsentText(true), empty);
	service.queueFollowUp({...ref, text: 'private follow-up'});
	t.deepEqual(service.unsentText(true), {drafts: false, followUps: true});
	service.stashDraft({projectId: projectB, threadId: threadC, text: 'note'});
	t.deepEqual(service.unsentText(true), {drafts: true, followUps: true});
	t.deepEqual(service.unsentText(false), empty);
	service.setDraftPresence({present: true});
	t.deepEqual(service.unsentText(false), {drafts: true, followUps: false});
	service.clearFollowUp(ref);
	service.clearProject(projectB);
	t.deepEqual(service.unsentText(true), {drafts: true, followUps: false});
	service.setDraftPresence({present: false});
	t.deepEqual(service.unsentText(true), empty);
});

test('claims wait while any thread in the project runs', t => {
	const f = endedFollowUp('next step');
	f.start(projectA, threadB, 'turn-b');
	const kept: ClaimFollowUpResult = {
		claimed: false,
		state: {followUp: {text: 'next step', status: 'armed'}, stashes: []},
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
	t.deepEqual(f.service.get(ref), {followUp: null, stashes: []});
});

test('an interrupted turn holds its follow-up, so only a manual claim releases it', t => {
	const f = fixture();
	f.start(projectA, threadA, 'turn-1');
	f.service.queueFollowUp({...ref, text: 'next step'});
	f.service.onTurnInterrupted(projectA, threadA, 'turn-1');
	f.end(projectA, threadA);
	const held: ComposerThreadState = {
		followUp: {text: 'next step', status: 'held'},
		stashes: [],
	};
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
	t.deepEqual(f.service.get(ref), {followUp: null, stashes: []});
});

test('duplicate auto claim tokens can only be consumed once', t => {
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
const fakeToken = '88888888-8888-4888-8888-888888888888';
const emptyView = {followUp: null, stashes: []};

function idAt(ids: readonly string[], index: number): string {
	const id = ids[index];
	if (id === undefined) throw new Error(`No stash at ${index}`);
	return id;
}

// The newest stash comes first in every view.
function newestStashId(state: ComposerThreadState): string {
	return idAt(
		state.stashes.map(stash => stash.id),
		0,
	);
}

test('stashes keep exact characters, newest first, and a claim returns the same text', t => {
	const {service} = fixture();
	const text = '  first line  \r\n\tsecond line with padding   ';
	service.stashDraft({...ref, text: 'older draft'});
	const state = service.stashDraft({...ref, text});
	t.is(state.followUp, null);
	t.deepEqual(
		state.stashes.map(stash => stash.preview),
		['first line', 'older draft'],
	);
	const stashId = newestStashId(state);
	const claim = service.claimStash({...ref, stashId});
	if (!claim.claimed) return t.fail('Expected the newest stash to be claimed');
	t.is(claim.stashId, stashId);
	t.is(claim.text, text);
	t.truthy(claim.claimToken);
	t.deepEqual(claim.state, state);
});

test('a thread holds at most 10 stashes, and the 11th is refused until one is consumed', t => {
	const {service} = fixture();
	const ids: string[] = [];
	for (let index = 0; index < MAX_STASHES_PER_THREAD; index++)
		ids.push(
			newestStashId(service.stashDraft({...ref, text: `draft ${index}`})),
		);
	refused(t, 'LIMIT', () => service.stashDraft({...ref, text: 'one too many'}));
	t.is(service.get(ref).stashes.length, MAX_STASHES_PER_THREAD);
	const oldest = idAt(ids, 0);
	const claim = service.claimStash({...ref, stashId: oldest});
	if (!claim.claimed) return t.fail('Expected the oldest stash to be claimed');
	service.consumeStash({...ref, stashId: oldest, claimToken: claim.claimToken});
	t.is(
		service.stashDraft({...ref, text: 'fits now'}).stashes.length,
		MAX_STASHES_PER_THREAD,
	);
});

test('stashes are kept per project and thread, and a claim or consume cannot cross threads', t => {
	const {service} = fixture();
	const stashId = newestStashId(
		service.stashDraft({...ref, text: 'only for thread A'}),
	);
	const sibling = {projectId: projectA, threadId: threadB};
	t.deepEqual(service.get(sibling), emptyView);
	t.deepEqual(service.claimStash({...sibling, stashId}), {
		claimed: false,
		state: emptyView,
	});
	t.deepEqual(
		service.consumeStash({...sibling, stashId, claimToken: fakeToken}),
		emptyView,
	);
	refused(t, 'NOT_FOUND', () =>
		service.claimStash({projectId: projectB, threadId: threadA, stashId}),
	);
	t.is(service.get(ref).stashes.length, 1);
});
