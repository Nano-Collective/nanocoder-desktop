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
	citeKey?: string;
	removed?: boolean;
}

export interface AssistantMessageCollector {
	push(event: TurnEvent): void;
	messages(): Map<string, string>;
}

// Reproduces the renderer's assistant-row grouping over a thread's TurnEvent
// stream (matching applyOne in source/renderer/transcript.ts) in O(1) amortised
// work per event so main verifies cited passages against the exact assistant
// row shown on screen without blocking on tool-heavy transcripts.
export function createAssistantMessageCollector(): AssistantMessageCollector {
	const rows: AssistantStreamRow[] = [];
	const turnToolIds = new Set<string>();
	const planRows = new Map<string | null, AssistantStreamRow>();
	const seenCompactions = new Set<string | null>();
	const seenSubagents = new Set<string | null>();
	const seenSessionMessages = new Set<string | null>();
	const messages = new Map<string, string>();
	let turnHasAgentOrMeta = false;
	let nextOrdinal = 0;

	const popRemoved = () => {
		while (rows.length > 0 && rows[rows.length - 1].removed) rows.pop();
	};

	const push = (event: TurnEvent) => {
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
					if (kind === 'agent' && last.citeKey !== undefined)
						messages.set(last.citeKey, last.text);
				} else {
					const citeKey =
						kind === 'agent' ? assistantCiteKey(nextOrdinal++) : undefined;
					rows.push({
						kind,
						messageId: event.messageId,
						text: event.text,
						citeKey,
					});
					if (kind === 'user') {
						turnToolIds.clear();
						turnHasAgentOrMeta = false;
					} else if (kind === 'agent' && citeKey !== undefined) {
						turnHasAgentOrMeta = true;
						messages.set(citeKey, event.text);
					}
				}
				break;
			}
			case 'tool':
				if (!turnToolIds.has(event.id)) {
					turnToolIds.add(event.id);
					rows.push({kind: 'tool', id: event.id});
				}
				break;
			case 'plan':
				if (event.content === null) {
					const existing = planRows.get(event.id);
					if (existing) {
						existing.removed = true;
						planRows.delete(event.id);
						popRemoved();
					}
				} else if (!planRows.has(event.id)) {
					const row: AssistantStreamRow = {kind: 'plan', id: event.id};
					planRows.set(event.id, row);
					rows.push(row);
				}
				break;
			case 'notice':
				rows.push({kind: 'notice'});
				break;
			case 'compaction':
			case 'compaction-chunk':
				if (!seenCompactions.has(event.id)) {
					seenCompactions.add(event.id);
					rows.push({kind: 'compaction', id: event.id});
				}
				break;
			case 'subagent':
				if (!seenSubagents.has(event.id)) {
					seenSubagents.add(event.id);
					rows.push({kind: 'subagent', id: event.id});
				}
				break;
			case 'session-message':
				if (!seenSessionMessages.has(event.id)) {
					seenSessionMessages.add(event.id);
					rows.push({kind: 'session-message', id: event.id});
				}
				break;
			default:
				break;
		}
		if (event.metadata && !turnHasAgentOrMeta) {
			turnHasAgentOrMeta = true;
			rows.push({kind: 'turn-metadata'});
		}
	};

	return {
		push,
		messages: () => messages,
	};
}

export function collectAssistantMessages(
	events: readonly TurnEvent[],
): Map<string, string> {
	const collector = createAssistantMessageCollector();
	for (const event of events) collector.push(event);
	return collector.messages();
}
