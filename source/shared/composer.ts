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

// Reproduces the renderer's assistant-row grouping over a thread's TurnEvent
// stream so main can verify cited passages against the exact assistant row.
export function collectAssistantMessages(
	events: readonly TurnEvent[],
): Map<string, string> {
	const messages = new Map<string, string>();
	const seenTools = new Set<string>();
	const seenPlans = new Set<string | null>();
	const seenCompactions = new Set<string>();
	const seenSubagents = new Set<string>();
	let lastKind: string | null = null;
	let lastMessageId: string | undefined;
	let currentKey: string | null = null;
	let assistantCount = 0;
	const pushOther = (kind: string, messageId?: string) => {
		lastKind = kind;
		lastMessageId = messageId;
		currentKey = null;
	};
	for (const event of events) {
		switch (event.type) {
			case 'text': {
				const join =
					lastKind === 'agent' &&
					lastMessageId === event.messageId &&
					currentKey !== null;
				if (join && currentKey !== null) {
					messages.set(
						currentKey,
						(messages.get(currentKey) ?? '') + event.text,
					);
				} else {
					currentKey = assistantCiteKey(assistantCount++);
					messages.set(currentKey, event.text);
				}
				lastKind = 'agent';
				lastMessageId = event.messageId;
				break;
			}
			case 'user':
				seenTools.clear();
				pushOther('user', event.messageId);
				break;
			case 'thought':
				pushOther('thought', event.messageId);
				break;
			case 'tool':
				if (!seenTools.has(event.id)) {
					seenTools.add(event.id);
					pushOther('tool');
				}
				break;
			case 'plan':
				if (event.content === null) {
					seenPlans.delete(event.id);
				} else if (!seenPlans.has(event.id)) {
					seenPlans.add(event.id);
					pushOther('plan');
				}
				break;
			case 'compaction':
			case 'compaction-chunk':
				if (!seenCompactions.has(event.id)) {
					seenCompactions.add(event.id);
					pushOther('compaction');
				}
				break;
			case 'subagent':
				if (!seenSubagents.has(event.id)) {
					seenSubagents.add(event.id);
					pushOther('subagent');
				}
				break;
			case 'notice':
			case 'session-message':
				pushOther(event.type);
				break;
			case 'metadata':
				if (lastKind === null) pushOther('turn-metadata');
				break;
			default:
				break;
		}
	}
	return messages;
}
