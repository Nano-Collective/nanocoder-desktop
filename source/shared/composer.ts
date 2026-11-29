import {
	type IpcResult,
	MAX_PROMPT_LENGTH,
	type ThreadRequest,
} from '@/shared/ipc';

export const MAX_FOLLOW_UP_LENGTH = MAX_PROMPT_LENGTH;
export const MAX_COMPOSER_THREADS = 128;
export const MAX_COMPOSER_BYTES = 4 * 1024 * 1024;
export const MAX_CITATION_QUOTE_LENGTH = 4_000;
export const MAX_CITATION_COMMENT_LENGTH = 1_000;
export const MAX_CITATIONS_PER_THREAD = 10;
export const MAX_STASHES_PER_THREAD = 10;
export const MAX_STASH_LENGTH = MAX_PROMPT_LENGTH;
export const MAX_STASH_PREVIEW_LENGTH = 80;

export const COMPOSER_CHANNELS = {
	get: 'composer:get',
	queueFollowUp: 'composer:queue-follow-up',
	clearFollowUp: 'composer:clear-follow-up',
	holdFollowUp: 'composer:hold-follow-up',
	claimFollowUp: 'composer:claim-follow-up',
	addCitation: 'composer:add-citation',
	removeCitation: 'composer:remove-citation',
	stashDraft: 'composer:stash-draft',
	popStash: 'composer:pop-stash',
} as const;

export type FollowUpClaimMode = 'auto' | 'manual';

export interface FollowUpClaimToken {
	token: string;
	mode: FollowUpClaimMode;
}

// Turn identities stay in main; the renderer sees only these fields.
export interface QueuedFollowUp {
	text: string;
	status: 'armed' | 'held';
}

// The quote is kept exactly as selected; the comment is trimmed.
export interface PassageCitation {
	id: string;
	rowKey: string;
	quote: string;
	comment?: string;
}

export interface DraftStash {
	id: string;
	text: string;
	preview: string;
}

export interface ComposerThreadState {
	followUp: QueuedFollowUp | null;
	citations: PassageCitation[];
	stashes: DraftStash[];
}

export type ClaimFollowUpResult =
	| {
			claimed: true;
			text: string;
			claimToken: string;
			state: ComposerThreadState;
	  }
	| {claimed: false; state: ComposerThreadState};

export type PopStashResult =
	| {restored: true; text: string; state: ComposerThreadState}
	| {restored: false; state: ComposerThreadState};

export interface ComposerRequests {
	get: ThreadRequest;
	queueFollowUp: ThreadRequest & {text: string};
	clearFollowUp: ThreadRequest;
	holdFollowUp: ThreadRequest;
	claimFollowUp: ThreadRequest & {mode: FollowUpClaimMode};
	addCitation: ThreadRequest & {
		rowKey: string;
		quote: string;
		comment?: string;
	};
	removeCitation: ThreadRequest & {citationId: string};
	stashDraft: ThreadRequest & {text: string};
	popStash: ThreadRequest & {stashId?: string};
}

export interface ComposerResults {
	get: ComposerThreadState;
	queueFollowUp: ComposerThreadState;
	clearFollowUp: ComposerThreadState;
	holdFollowUp: ComposerThreadState;
	claimFollowUp: ClaimFollowUpResult;
	addCitation: ComposerThreadState;
	removeCitation: ComposerThreadState;
	stashDraft: ComposerThreadState;
	popStash: PopStashResult;
}

export type ComposerApi = {
	[K in keyof ComposerRequests]: (
		request: ComposerRequests[K],
	) => Promise<IpcResult<ComposerResults[K]>>;
};
