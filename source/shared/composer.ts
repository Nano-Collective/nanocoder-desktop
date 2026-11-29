import {
	type IpcResult,
	MAX_PROMPT_LENGTH,
	type ThreadRequest,
	type TurnEvent,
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
	claimStash: 'composer:claim-stash',
	consumeStash: 'composer:consume-stash',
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
	citationCount?: number;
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

export type ClaimStashResult =
	| {
			claimed: true;
			stashId: string;
			claimToken: string;
			text: string;
			state: ComposerThreadState;
	  }
	| {claimed: false; state: ComposerThreadState};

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
	claimStash: ThreadRequest & {stashId?: string};
	consumeStash: ThreadRequest & {stashId: string; claimToken: string};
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
	claimStash: ClaimStashResult;
	consumeStash: ComposerThreadState;
}

export type ComposerApi = {
	[K in keyof ComposerRequests]: (
		request: ComposerRequests[K],
	) => Promise<IpcResult<ComposerResults[K]>>;
};

export function assistantCiteKey(ordinal: number): string {
	return `assistant:${ordinal}`;
}

interface AssistantStreamRow {
	kind:
		| 'user'
		| 'agent'
		| 'thought'
		| 'tool'
		| 'plan'
		| 'notice'
		| 'compaction'
		| 'subagent'
		| 'session-message'
		| 'turn-metadata';
	id?: string | null;
	messageId?: string;
	text?: string;
}

// Reproduces the renderer's assistant-row grouping over a thread's TurnEvent
// stream (matching applyOne in source/renderer/transcript.ts) so main verifies
// cited passages against the exact assistant row shown on screen.
export function collectAssistantMessages(
	events: readonly TurnEvent[],
): Map<string, string> {
	let rows: AssistantStreamRow[] = [];
	const hasRow = (kind: AssistantStreamRow['kind'], id: string | null) =>
		rows.some(row => row.kind === kind && row.id === id);
	for (const event of events) {
		switch (event.type) {
			case 'user':
			case 'text':
			case 'thought': {
				const kind = event.type === 'text' ? 'agent' : event.type;
				const last = rows.at(-1);
				const join =
					last?.kind === kind &&
					last.messageId === event.messageId &&
					(kind !== 'user' || event.messageId !== undefined);
				if (join && last) {
					last.text = (last.text ?? '') + event.text;
				} else {
					rows.push({kind, messageId: event.messageId, text: event.text});
				}
				break;
			}
			case 'tool': {
				let turnStart = -1;
				for (let index = rows.length - 1; index >= 0; index--) {
					if (rows[index].kind === 'user') {
						turnStart = index;
						break;
					}
				}
				let exists = false;
				for (let index = turnStart + 1; index < rows.length; index++) {
					if (rows[index].kind === 'tool' && rows[index].id === event.id) {
						exists = true;
						break;
					}
				}
				if (!exists) rows.push({kind: 'tool', id: event.id});
				break;
			}
			case 'plan':
				if (event.content === null) {
					rows = rows.filter(row => row.kind !== 'plan' || row.id !== event.id);
				} else if (!hasRow('plan', event.id)) {
					rows.push({kind: 'plan', id: event.id});
				}
				break;
			case 'notice':
				rows.push({kind: 'notice'});
				break;
			case 'compaction':
			case 'compaction-chunk':
				if (!hasRow('compaction', event.id))
					rows.push({kind: 'compaction', id: event.id});
				break;
			case 'subagent':
				if (!hasRow('subagent', event.id))
					rows.push({kind: 'subagent', id: event.id});
				break;
			case 'session-message':
				if (!hasRow('session-message', event.id))
					rows.push({kind: 'session-message', id: event.id});
				break;
			default:
				break;
		}
		if (event.metadata) {
			let attached = false;
			for (let pos = rows.length - 1; pos >= 0; pos--) {
				const {kind} = rows[pos];
				if (kind === 'user') break;
				if (kind === 'turn-metadata' || kind === 'agent') {
					attached = true;
					break;
				}
			}
			if (!attached) rows.push({kind: 'turn-metadata'});
		}
	}
	const messages = new Map<string, string>();
	let ordinal = 0;
	for (const row of rows) {
		if (row.kind === 'agent')
			messages.set(assistantCiteKey(ordinal++), row.text ?? '');
	}
	return messages;
}
