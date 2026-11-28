import {
	type IpcResult,
	MAX_PROMPT_LENGTH,
	type ThreadRequest,
} from '@/shared/ipc';

export const MAX_FOLLOW_UP_LENGTH = MAX_PROMPT_LENGTH;
export const MAX_COMPOSER_THREADS = 128;
export const MAX_COMPOSER_BYTES = 4 * 1024 * 1024;

export const COMPOSER_CHANNELS = {
	get: 'composer:get',
	queueFollowUp: 'composer:queue-follow-up',
	clearFollowUp: 'composer:clear-follow-up',
	claimFollowUp: 'composer:claim-follow-up',
} as const;

// Turn identities stay in main; the renderer sees only these fields.
export interface QueuedFollowUp {
	text: string;
	status: 'armed' | 'held';
}

export interface ComposerThreadState {
	followUp: QueuedFollowUp | null;
}

export type ClaimFollowUpResult =
	| {claimed: true; text: string; state: ComposerThreadState}
	| {claimed: false; state: ComposerThreadState};

export interface ComposerRequests {
	get: ThreadRequest;
	queueFollowUp: ThreadRequest & {text: string};
	clearFollowUp: ThreadRequest;
	claimFollowUp: ThreadRequest & {mode: 'auto' | 'manual'};
}

export interface ComposerResults {
	get: ComposerThreadState;
	queueFollowUp: ComposerThreadState;
	clearFollowUp: ComposerThreadState;
	claimFollowUp: ClaimFollowUpResult;
}

export type ComposerApi = {
	[K in keyof ComposerRequests]: (
		request: ComposerRequests[K],
	) => Promise<IpcResult<ComposerResults[K]>>;
};
