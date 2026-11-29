import {
	type ComposerApi,
	type ComposerThreadState,
	type DraftStash,
	type PassageCitation,
	type QueuedFollowUp,
} from '@/shared/composer';
import {
	type IpcResult,
	MAX_PROMPT_LENGTH,
	type ThreadRequest,
} from '@/shared/ipc';

export type QueuedFollowUpStatus = QueuedFollowUp['status'];

export type FollowUpTrigger = 'auto' | 'manual';

export type FollowUpScope = ThreadRequest;

export type FollowUpBridge = Pick<
	ComposerApi,
	| 'get'
	| 'queueFollowUp'
	| 'clearFollowUp'
	| 'holdFollowUp'
	| 'claimFollowUp'
	| 'addCitation'
	| 'removeCitation'
	| 'stashDraft'
	| 'claimStash'
	| 'consumeStash'
>;

export interface ComposerStatusInput {
	running: boolean;
	waitingForDecision: boolean;
	hasQueued: boolean;
	queuedStatus: QueuedFollowUpStatus | null;
	// Blocks sending for a reason other than the running turn; null when only the turn is in the way.
	sendReason: string | null;
	editable: boolean;
	draftOverLimit: boolean;
}

export interface ComposerStatusCopy {
	placeholder: string;
	hint: string;
}

const CANNOT_ACCEPT = 'this thread cannot accept input';
const OVER_LIMIT = `message is over ${MAX_PROMPT_LENGTH.toLocaleString('en-US')} characters · shorten it to send`;
const READ_FAILED = 'the composer state could not be read';
const WRITE_FAILED = 'the composer update could not be saved';
const CLAIM_FAILED = 'the follow-up could not be sent';

export function composerStatusCopy(
	input: ComposerStatusInput,
): ComposerStatusCopy {
	return {
		placeholder:
			input.running && input.editable ? 'queue a follow-up…' : 'ask anything…',
		hint: blockedReason(input) ?? queueHint(input),
	};
}

export type FollowUpClaim =
	| {
			status: 'claimed';
			projectId: string;
			threadId: string;
			text: string;
			claimToken: string;
			mode: FollowUpTrigger;
	  }
	| {status: 'unavailable'}
	| {status: 'busy'}
	| {status: 'failed'; message: string};

export type StashClaim =
	| {status: 'claimed'; stashId: string; claimToken: string; text: string}
	| {status: 'unavailable'}
	| {status: 'failed'; message: string};

export interface FollowUpViewState {
	projectId: string | null;
	threadId: string | null;
	loaded: boolean;
	followUp: QueuedFollowUp | null;
	citations: PassageCitation[];
	stashes: DraftStash[];
	pending: boolean;
	citationPending: boolean;
	stashPending: boolean;
	draftPending: boolean;
	claiming: FollowUpTrigger | null;
	error: string | null;
}

const initialView = (): FollowUpViewState => ({
	projectId: null,
	threadId: null,
	loaded: false,
	followUp: null,
	citations: [],
	stashes: [],
	pending: false,
	citationPending: false,
	stashPending: false,
	draftPending: false,
	claiming: null,
	error: null,
});

export function createFollowUpController(options: {
	bridge: FollowUpBridge;
	onChange(state: FollowUpViewState): void;
}) {
	let state = initialView();
	let disposed = false;
	// Bumped on every thread switch and on dispose; answers from older generations never touch the view.
	let generation = 0;
	let pendingWrites = 0;
	let pendingCitationWrites = 0;
	let pendingStashWrites = 0;
	let pendingDraftWrites = 0;
	// Reads that started before a write settled are stale and dropped.
	let settledWrites = 0;
	let claimGeneration: number | null = null;
	let draftBusyGeneration: number | null = null;

	const update = (patch: Partial<FollowUpViewState>) => {
		if (disposed) return;
		state = {...state, ...patch};
		options.onChange(structuredClone(state));
	};
	const current = (token: number) => !disposed && token === generation;
	const scope = (): FollowUpScope | null =>
		state.projectId !== null && state.threadId !== null
			? {projectId: state.projectId, threadId: state.threadId}
			: null;
	const applyState = (token: number, next: ComposerThreadState) => {
		if (current(token))
			update({
				followUp: next.followUp,
				citations: next.citations,
				stashes: next.stashes,
				loaded: true,
				error: null,
			});
	};
	const fail = (token: number, message: string) => {
		if (current(token)) update({error: message});
	};
	const begin = (
		token: number,
		patch: Partial<FollowUpViewState> = {},
		kind?: 'citation' | 'stash' | 'queue',
	) => {
		pendingWrites++;
		if (kind === 'citation') pendingCitationWrites++;
		if (kind === 'stash') pendingStashWrites++;
		if (kind === 'stash' || kind === 'queue') pendingDraftWrites++;
		if (current(token))
			update({
				pending: true,
				citationPending: pendingCitationWrites > 0,
				stashPending: pendingStashWrites > 0,
				draftPending: pendingDraftWrites > 0,
				error: null,
				...patch,
			});
	};
	const finish = (
		token: number,
		patch: Partial<FollowUpViewState> = {},
		kind?: 'citation' | 'stash' | 'queue',
	) => {
		if (!current(token)) return;
		settledWrites++;
		pendingWrites--;
		if (kind === 'citation') pendingCitationWrites--;
		if (kind === 'stash') pendingStashWrites--;
		if (kind === 'stash' || kind === 'queue') pendingDraftWrites--;
		update({
			pending: pendingWrites > 0,
			citationPending: pendingCitationWrites > 0,
			stashPending: pendingStashWrites > 0,
			draftPending: pendingDraftWrites > 0,
			...patch,
		});
	};

	const refresh = async () => {
		const target = scope();
		if (disposed || !target) return;
		const token = generation;
		const settled = settledWrites;
		try {
			const result = await options.bridge.get(target);
			if (settled !== settledWrites) return;
			if (result.ok) applyState(token, result.value);
			else fail(token, result.error.message);
		} catch {
			if (settled === settledWrites) fail(token, READ_FAILED);
		}
	};

	const select = async (projectId: string | null, threadId: string | null) => {
		if (
			disposed ||
			(projectId === state.projectId && threadId === state.threadId)
		)
			return;
		generation++;
		pendingWrites = 0;
		pendingCitationWrites = 0;
		pendingStashWrites = 0;
		pendingDraftWrites = 0;
		settledWrites = 0;
		draftBusyGeneration = null;
		update({
			projectId,
			threadId,
			loaded: false,
			followUp: null,
			citations: [],
			stashes: [],
			pending: false,
			citationPending: false,
			stashPending: false,
			draftPending: false,
			claiming: null,
			error: null,
		});
		await refresh();
	};

	const writeState = async (
		write: () => Promise<IpcResult<ComposerThreadState>>,
		kind?: 'citation' | 'stash' | 'queue',
	): Promise<boolean> => {
		const token = generation;
		begin(token, {}, kind);
		try {
			const result = await write();
			if (result.ok) {
				applyState(token, result.value);
				return true;
			}
			fail(token, result.error.message);
		} catch {
			fail(token, WRITE_FAILED);
		} finally {
			finish(token, {}, kind);
		}
		return false;
	};

	const queue = async (text: string): Promise<boolean> => {
		const target = scope();
		if (disposed || !target || text.trim() === '') return false;
		if (draftBusyGeneration === generation) return false;
		const token = generation;
		draftBusyGeneration = token;
		try {
			return await writeState(
				() => options.bridge.queueFollowUp({...target, text}),
				'queue',
			);
		} finally {
			if (draftBusyGeneration === token) draftBusyGeneration = null;
		}
	};

	const clear = async (): Promise<boolean> => {
		const target = scope();
		if (disposed || !target) return false;
		return writeState(() => options.bridge.clearFollowUp(target));
	};

	const hold = async (): Promise<boolean> => {
		const target = scope();
		if (disposed || !target) return false;
		return writeState(() => options.bridge.holdFollowUp(target));
	};

	const addCitation = async (
		rowKey: string,
		quote: string,
		comment?: string,
	): Promise<boolean> => {
		const target = scope();
		if (disposed || !target || quote.trim() === '') return false;
		return writeState(
			() =>
				options.bridge.addCitation({
					...target,
					rowKey,
					quote,
					...(comment !== undefined ? {comment} : {}),
				}),
			'citation',
		);
	};

	const removeCitation = async (citationId: string): Promise<boolean> => {
		const target = scope();
		if (disposed || !target) return false;
		return writeState(
			() => options.bridge.removeCitation({...target, citationId}),
			'citation',
		);
	};

	const stashDraft = async (text: string): Promise<boolean> => {
		const target = scope();
		if (disposed || !target || text.trim() === '') return false;
		if (draftBusyGeneration === generation) return false;
		const token = generation;
		draftBusyGeneration = token;
		try {
			return await writeState(
				() => options.bridge.stashDraft({...target, text}),
				'stash',
			);
		} finally {
			if (draftBusyGeneration === token) draftBusyGeneration = null;
		}
	};

	const dropCitations = (citationIds: readonly string[]) => {
		if (disposed || citationIds.length === 0 || state.citations.length === 0)
			return;
		const remove = new Set(citationIds);
		const kept = state.citations.filter(item => !remove.has(item.id));
		if (kept.length !== state.citations.length) update({citations: kept});
	};

	const claimStash = async (stashId?: string): Promise<StashClaim> => {
		const target = scope();
		if (disposed || !target) return {status: 'unavailable'};
		if (draftBusyGeneration === generation) return {status: 'unavailable'};
		const token = generation;
		draftBusyGeneration = token;
		begin(token, {}, 'stash');
		try {
			const result = await options.bridge.claimStash({
				...target,
				...(stashId !== undefined ? {stashId} : {}),
			});
			if (!current(token)) return {status: 'unavailable'};
			if (!result.ok) {
				fail(token, result.error.message);
				return {status: 'failed', message: result.error.message};
			}
			applyState(token, result.value.state);
			return result.value.claimed
				? {
						status: 'claimed',
						stashId: result.value.stashId,
						claimToken: result.value.claimToken,
						text: result.value.text,
					}
				: {status: 'unavailable'};
		} catch {
			if (!current(token)) return {status: 'unavailable'};
			fail(token, WRITE_FAILED);
			return {status: 'failed', message: WRITE_FAILED};
		} finally {
			if (draftBusyGeneration === token) draftBusyGeneration = null;
			finish(token, {}, 'stash');
		}
	};

	const consumeStash = async (
		stashId: string,
		claimToken: string,
	): Promise<boolean> => {
		const target = scope();
		if (disposed || !target) return false;
		return writeState(
			() => options.bridge.consumeStash({...target, stashId, claimToken}),
			'stash',
		);
	};

	const claim = async (trigger: FollowUpTrigger): Promise<FollowUpClaim> => {
		const target = scope();
		if (disposed || !target) return {status: 'unavailable'};
		if (claimGeneration === generation) return {status: 'busy'};
		const token = generation;
		claimGeneration = token;
		begin(token, {claiming: trigger});
		try {
			const result = await options.bridge.claimFollowUp({
				...target,
				mode: trigger,
			});
			if (!current(token)) return {status: 'unavailable'};
			if (!result.ok) {
				fail(token, result.error.message);
				return {status: 'failed', message: result.error.message};
			}
			applyState(token, result.value.state);
			return result.value.claimed
				? {
						status: 'claimed',
						...target,
						text: result.value.text,
						claimToken: result.value.claimToken,
						mode: trigger,
					}
				: {status: 'unavailable'};
		} catch {
			if (!current(token)) return {status: 'unavailable'};
			fail(token, CLAIM_FAILED);
			return {status: 'failed', message: CLAIM_FAILED};
		} finally {
			if (claimGeneration === token) claimGeneration = null;
			finish(token, {claiming: null});
		}
	};

	return {
		getState: () => structuredClone(state),
		select,
		refresh,
		queue,
		clear,
		hold,
		addCitation,
		removeCitation,
		dropCitations,
		stashDraft,
		claimStash,
		consumeStash,
		claimAuto: () => claim('auto'),
		claimManual: () => claim('manual'),
		dispose() {
			if (disposed) return;
			disposed = true;
			generation++;
			state = initialView();
		},
	};
}

function blockedReason(input: ComposerStatusInput): string | null {
	if (input.sendReason !== null) return input.sendReason;
	if (!input.editable) return CANNOT_ACCEPT;
	return input.draftOverLimit ? OVER_LIMIT : null;
}

function queueHint(input: ComposerStatusInput): string {
	if (!input.running)
		return input.queuedStatus === 'armed'
			? 'follow-up queued for automatic send'
			: input.hasQueued
				? 'follow-up held · review and send when ready'
				: 'ready for your next message';
	if (input.waitingForDecision) {
		if (!input.hasQueued)
			return 'waiting for your decision · enter queues a follow-up';
		return input.queuedStatus === 'armed'
			? 'waiting for your decision · follow-up queued for when this turn finishes'
			: 'waiting for your decision · follow-up held for manual send';
	}
	if (!input.hasQueued) return 'turn in progress · enter queues a follow-up';
	return input.queuedStatus === 'armed'
		? 'turn in progress · follow-up queued for when this turn finishes'
		: 'turn in progress · follow-up held for manual send';
}
