import {randomUUID} from 'node:crypto';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ClaimFollowUpResult,
	type ComposerRequests,
	type ComposerThreadState,
	type DraftStash,
	type FollowUpClaimToken,
	MAX_CITATION_COMMENT_LENGTH,
	MAX_CITATION_QUOTE_LENGTH,
	MAX_CITATIONS_PER_THREAD,
	MAX_COMPOSER_BYTES,
	MAX_COMPOSER_THREADS,
	MAX_FOLLOW_UP_LENGTH,
	MAX_STASH_LENGTH,
	MAX_STASH_PREVIEW_LENGTH,
	MAX_STASHES_PER_THREAD,
	type PassageCitation,
	type PopStashResult,
} from '@/shared/composer';

export interface ComposerStateOptions {
	hasThread(projectId: string, threadId: string): boolean;
	isThreadMutable(projectId: string, threadId: string): boolean;
	activeTurnId(projectId: string, threadId: string): string | null;
	isProjectBusy(projectId: string, excludeThreadId: string): boolean;
}

export interface CitationConsumptionItem {
	id: string;
	quote: string;
	comment?: string;
}

export interface ComposerStateService {
	get(request: ComposerRequests['get']): ComposerThreadState;
	queueFollowUp(
		request: ComposerRequests['queueFollowUp'],
	): ComposerThreadState;
	clearFollowUp(
		request: ComposerRequests['clearFollowUp'],
	): ComposerThreadState;
	holdFollowUp(request: ComposerRequests['holdFollowUp']): ComposerThreadState;
	claimFollowUp(
		request: ComposerRequests['claimFollowUp'],
	): ClaimFollowUpResult;
	canConsumeClaim(
		projectId: string,
		threadId: string,
		claim: FollowUpClaimToken,
		text: string,
		admittingTurnId?: string,
	): boolean;
	consumeClaim(
		projectId: string,
		threadId: string,
		claim: FollowUpClaimToken,
		text: string,
		admittingTurnId?: string,
	): boolean;
	addCitation(request: ComposerRequests['addCitation']): ComposerThreadState;
	removeCitation(
		request: ComposerRequests['removeCitation'],
	): ComposerThreadState;
	canConsumeCitations(
		projectId: string,
		threadId: string,
		citations: readonly CitationConsumptionItem[],
	): boolean;
	consumeCitations(
		projectId: string,
		threadId: string,
		citations: readonly CitationConsumptionItem[],
	): boolean;
	stashDraft(request: ComposerRequests['stashDraft']): ComposerThreadState;
	popStash(request: ComposerRequests['popStash']): PopStashResult;
	onTurnStarted(projectId: string, threadId: string, turnId: string): void;
	onTurnEndedNatural(projectId: string, threadId: string, turnId: string): void;
	// Without a turn id, every armed follow-up of the thread is held.
	onTurnInterrupted(projectId: string, threadId: string, turnId?: string): void;
	holdOtherThreads(projectId: string, threadId: string): void;
	holdProject(projectId: string): void;
	holdAll(): void;
	clearThread(projectId: string, threadId: string): void;
	clearProject(projectId: string): void;
	dispose(): void;
}

interface FollowUpEntry {
	token: string;
	text: string;
	bytes: number;
	status: 'armed' | 'held';
	turnId: string | null;
	completedTurnId: string | null;
	claimMode: FollowUpClaimToken['mode'] | null;
}

interface CitationEntry extends PassageCitation {
	bytes: number;
}

interface StashEntry extends DraftStash {
	bytes: number;
}

// Memory only: drafts, follow-ups, citations and stashes never touch disk or logs.
interface ThreadEntry {
	projectId: string;
	followUp: FollowUpEntry | null;
	citations: CitationEntry[];
	stashes: StashEntry[];
	bytes: number;
}

function keyOf(projectId: string, threadId: string): string {
	return `${projectId}\u0000${threadId}`;
}

function viewOf(entry: ThreadEntry | undefined): ComposerThreadState {
	if (!entry) return {followUp: null, citations: [], stashes: []};
	return {
		followUp: entry.followUp
			? {text: entry.followUp.text, status: entry.followUp.status}
			: null,
		citations: entry.citations.map(({id, rowKey, quote, comment}) =>
			comment !== undefined
				? {id, rowKey, quote, comment}
				: {id, rowKey, quote},
		),
		stashes: entry.stashes.map(({id, text, preview}) => ({id, text, preview})),
	};
}

function firstLinePreview(text: string): string {
	const line =
		text
			.split(/\r?\n/u)
			.map(part => part.replace(/\s+/gu, ' ').trim())
			.find(part => part.length > 0) ?? '';
	const chars = Array.from(line);
	if (chars.length <= MAX_STASH_PREVIEW_LENGTH) return line;
	return `${chars
		.slice(0, MAX_STASH_PREVIEW_LENGTH - 1)
		.join('')
		.trimEnd()}…`;
}

function citationBytes(
	rowKey: string,
	quote: string,
	comment?: string,
): number {
	return (
		Buffer.byteLength(rowKey) +
		Buffer.byteLength(quote) +
		(comment !== undefined ? Buffer.byteLength(comment) : 0)
	);
}

export function createComposerStateService(
	options: ComposerStateOptions,
): ComposerStateService {
	const entries = new Map<string, ThreadEntry>();
	let storedBytes = 0;

	const pruneIfEmpty = (key: string) => {
		const entry = entries.get(key);
		if (
			entry &&
			entry.followUp === null &&
			entry.citations.length === 0 &&
			entry.stashes.length === 0
		) {
			storedBytes -= entry.bytes;
			entries.delete(key);
		}
	};
	const removeThread = (key: string) => {
		const entry = entries.get(key);
		if (!entry) return;
		storedBytes -= entry.bytes;
		entries.delete(key);
	};
	const ensureCapacity = (
		key: string,
		deltaBytes: number,
		threadLimitMessage: string,
		byteLimitMessage: string,
	) => {
		if (!entries.has(key) && entries.size >= MAX_COMPOSER_THREADS)
			throw new IpcFailure('LIMIT', threadLimitMessage);
		if (storedBytes + deltaBytes > MAX_COMPOSER_BYTES)
			throw new IpcFailure('LIMIT', byteLimitMessage);
	};
	const getOrCreate = (key: string, projectId: string): ThreadEntry => {
		let entry = entries.get(key);
		if (!entry) {
			entry = {
				projectId,
				followUp: null,
				citations: [],
				stashes: [],
				bytes: 0,
			};
			entries.set(key, entry);
		}
		return entry;
	};
	const hold = (followUp: FollowUpEntry) => {
		followUp.status = 'held';
		followUp.token = randomUUID();
		followUp.claimMode = null;
		followUp.turnId = null;
		followUp.completedTurnId = null;
	};
	const requireThread = (projectId: string, threadId: string) => {
		if (!options.hasThread(projectId, threadId))
			throw new IpcFailure('NOT_FOUND', 'Thread not found');
	};
	const requireMutableThread = (projectId: string, threadId: string) => {
		requireThread(projectId, threadId);
		if (!options.isThreadMutable(projectId, threadId))
			throw new IpcFailure('DENIED', 'This thread is view-only');
	};
	// A claim waits for this thread's turn and any other turn in the project.
	const isBusy = (
		projectId: string,
		threadId: string,
		admittingTurnId?: string,
	) => {
		const active = options.activeTurnId(projectId, threadId);
		return (
			(active !== null && active !== admittingTurnId) ||
			options.isProjectBusy(projectId, threadId)
		);
	};
	const isReleasable = (
		followUp: FollowUpEntry,
		mode: FollowUpClaimToken['mode'],
	) =>
		mode === 'manual' ||
		(followUp.status === 'armed' &&
			followUp.completedTurnId !== null &&
			followUp.completedTurnId === followUp.turnId);

	const matchCitations = (
		entry: ThreadEntry | undefined,
		citations: readonly CitationConsumptionItem[],
	): Set<string> | null => {
		if (citations.length === 0) return new Set();
		if (!entry) return null;
		const byId = new Map(entry.citations.map(item => [item.id, item]));
		const ids = new Set<string>();
		for (const item of citations) {
			if (ids.has(item.id)) return null;
			const stored = byId.get(item.id);
			if (
				!stored ||
				stored.quote !== item.quote ||
				stored.comment !== item.comment
			)
				return null;
			ids.add(item.id);
		}
		return ids;
	};

	return {
		get({projectId, threadId}) {
			return viewOf(entries.get(keyOf(projectId, threadId)));
		},
		queueFollowUp({projectId, threadId, text: draft}) {
			requireMutableThread(projectId, threadId);
			const text = draft.trim();
			if (text.length === 0)
				throw new IpcFailure('VALIDATION', 'The follow-up is empty');
			// A longer follow-up is refused, never cut down.
			if (text.length > MAX_FOLLOW_UP_LENGTH)
				throw new IpcFailure('LIMIT', 'The follow-up is too long');
			if (options.isProjectBusy(projectId, threadId))
				throw new IpcFailure(
					'BUSY',
					'Another thread in this project is running',
				);
			const key = keyOf(projectId, threadId);
			const previous = entries.get(key)?.followUp ?? null;
			const bytes = Buffer.byteLength(text);
			const delta = bytes - (previous?.bytes ?? 0);
			ensureCapacity(
				key,
				delta,
				'Too many threads have composer items',
				'Too much composer text is held in memory',
			);
			const turnId = options.activeTurnId(projectId, threadId);
			const entry = getOrCreate(key, projectId);
			entry.followUp = {
				token: randomUUID(),
				text,
				bytes,
				status: turnId === null ? 'held' : 'armed',
				turnId,
				completedTurnId: null,
				claimMode: null,
			};
			entry.bytes += delta;
			storedBytes += delta;
			return viewOf(entry);
		},
		clearFollowUp({projectId, threadId}) {
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (entry?.followUp) {
				entry.bytes -= entry.followUp.bytes;
				storedBytes -= entry.followUp.bytes;
				entry.followUp = null;
				pruneIfEmpty(key);
			}
			return viewOf(entries.get(key));
		},
		holdFollowUp({projectId, threadId}) {
			const entry = entries.get(keyOf(projectId, threadId));
			if (entry?.followUp && entry.followUp.status === 'armed')
				hold(entry.followUp);
			return viewOf(entry);
		},
		claimFollowUp({projectId, threadId, mode}) {
			requireThread(projectId, threadId);
			const entry = entries.get(keyOf(projectId, threadId));
			const followUp = entry?.followUp ?? null;
			if (
				!followUp ||
				!options.isThreadMutable(projectId, threadId) ||
				isBusy(projectId, threadId) ||
				!isReleasable(followUp, mode)
			)
				return {claimed: false, state: viewOf(entry)};
			if (followUp.claimMode !== mode) followUp.token = randomUUID();
			followUp.claimMode = mode;
			return {
				claimed: true,
				text: followUp.text,
				claimToken: followUp.token,
				state: viewOf(entry),
			};
		},
		canConsumeClaim(projectId, threadId, claim, text, admittingTurnId) {
			const followUp = entries.get(keyOf(projectId, threadId))?.followUp;
			return Boolean(
				followUp &&
					followUp.token === claim.token &&
					followUp.claimMode === claim.mode &&
					followUp.text === text &&
					options.isThreadMutable(projectId, threadId) &&
					!isBusy(projectId, threadId, admittingTurnId) &&
					isReleasable(followUp, claim.mode),
			);
		},
		consumeClaim(projectId, threadId, claim, text, admittingTurnId) {
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			const followUp = entry?.followUp;
			if (
				!entry ||
				!followUp ||
				followUp.token !== claim.token ||
				followUp.claimMode !== claim.mode ||
				followUp.text !== text ||
				!options.isThreadMutable(projectId, threadId) ||
				isBusy(projectId, threadId, admittingTurnId) ||
				!isReleasable(followUp, claim.mode)
			)
				return false;
			entry.bytes -= followUp.bytes;
			storedBytes -= followUp.bytes;
			entry.followUp = null;
			pruneIfEmpty(key);
			return true;
		},
		addCitation({projectId, threadId, rowKey, quote, comment: rawComment}) {
			requireMutableThread(projectId, threadId);
			if (rowKey.trim().length === 0)
				throw new IpcFailure('VALIDATION', 'The cited message is missing');
			if (quote.trim().length === 0)
				throw new IpcFailure('VALIDATION', 'The cited passage is empty');
			if (quote.length > MAX_CITATION_QUOTE_LENGTH)
				throw new IpcFailure('LIMIT', 'The cited passage is too long');
			const trimmedComment = rawComment?.trim();
			const comment =
				trimmedComment && trimmedComment.length > 0
					? trimmedComment
					: undefined;
			if (comment && comment.length > MAX_CITATION_COMMENT_LENGTH)
				throw new IpcFailure('LIMIT', 'The citation comment is too long');
			const key = keyOf(projectId, threadId);
			const existing = entries.get(key);
			if ((existing?.citations.length ?? 0) >= MAX_CITATIONS_PER_THREAD)
				throw new IpcFailure(
					'LIMIT',
					'Too many citations are attached to this thread',
				);
			const bytes = citationBytes(rowKey, quote, comment);
			ensureCapacity(
				key,
				bytes,
				'Too many threads have composer items',
				'Too much composer text is held in memory',
			);
			const entry = getOrCreate(key, projectId);
			entry.citations.push({
				id: randomUUID(),
				rowKey,
				quote,
				...(comment !== undefined ? {comment} : {}),
				bytes,
			});
			entry.bytes += bytes;
			storedBytes += bytes;
			return viewOf(entry);
		},
		removeCitation({projectId, threadId, citationId}) {
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (entry) {
				const index = entry.citations.findIndex(item => item.id === citationId);
				if (index >= 0) {
					const [removed] = entry.citations.splice(index, 1);
					entry.bytes -= removed.bytes;
					storedBytes -= removed.bytes;
					pruneIfEmpty(key);
				}
			}
			return viewOf(entries.get(key));
		},
		canConsumeCitations(projectId, threadId, citations) {
			if (citations.length === 0) return true;
			if (
				!options.hasThread(projectId, threadId) ||
				!options.isThreadMutable(projectId, threadId)
			)
				return false;
			return (
				matchCitations(entries.get(keyOf(projectId, threadId)), citations) !==
				null
			);
		},
		consumeCitations(projectId, threadId, citations) {
			if (citations.length === 0) return true;
			if (
				!options.hasThread(projectId, threadId) ||
				!options.isThreadMutable(projectId, threadId)
			)
				return false;
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			const ids = matchCitations(entry, citations);
			if (!entry || !ids) return false;
			const kept: CitationEntry[] = [];
			for (const item of entry.citations) {
				if (ids.has(item.id)) {
					entry.bytes -= item.bytes;
					storedBytes -= item.bytes;
				} else {
					kept.push(item);
				}
			}
			entry.citations = kept;
			pruneIfEmpty(key);
			return true;
		},
		stashDraft({projectId, threadId, text}) {
			requireMutableThread(projectId, threadId);
			if (text.trim().length === 0)
				throw new IpcFailure('VALIDATION', 'There is no draft text to stash');
			if (text.length > MAX_STASH_LENGTH)
				throw new IpcFailure('LIMIT', 'The draft is too long to stash');
			const key = keyOf(projectId, threadId);
			const existing = entries.get(key);
			if ((existing?.stashes.length ?? 0) >= MAX_STASHES_PER_THREAD)
				throw new IpcFailure('LIMIT', 'Too many stashed drafts in this thread');
			const preview = firstLinePreview(text);
			const bytes = Buffer.byteLength(text) + Buffer.byteLength(preview);
			ensureCapacity(
				key,
				bytes,
				'Too many threads have composer items',
				'Too much composer text is held in memory',
			);
			const entry = getOrCreate(key, projectId);
			entry.stashes.unshift({
				id: randomUUID(),
				text,
				preview,
				bytes,
			});
			entry.bytes += bytes;
			storedBytes += bytes;
			return viewOf(entry);
		},
		popStash({projectId, threadId, stashId}) {
			requireMutableThread(projectId, threadId);
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (!entry || entry.stashes.length === 0)
				return {restored: false, state: viewOf(entry)};
			let index = -1;
			if (stashId !== undefined) {
				index = entry.stashes.findIndex(item => item.id === stashId);
			} else if (entry.stashes.length === 1) {
				index = 0;
			}
			if (index < 0) return {restored: false, state: viewOf(entry)};
			const [removed] = entry.stashes.splice(index, 1);
			entry.bytes -= removed.bytes;
			storedBytes -= removed.bytes;
			pruneIfEmpty(key);
			return {
				restored: true,
				text: removed.text,
				state: viewOf(entries.get(key)),
			};
		},
		onTurnStarted(projectId, threadId, turnId) {
			const followUp = entries.get(keyOf(projectId, threadId))?.followUp;
			if (followUp && followUp.status === 'armed' && followUp.turnId !== turnId)
				hold(followUp);
		},
		onTurnEndedNatural(projectId, threadId, turnId) {
			const followUp = entries.get(keyOf(projectId, threadId))?.followUp;
			if (followUp && followUp.turnId === turnId)
				followUp.completedTurnId = turnId;
		},
		onTurnInterrupted(projectId, threadId, turnId) {
			const followUp = entries.get(keyOf(projectId, threadId))?.followUp;
			if (
				followUp &&
				followUp.status === 'armed' &&
				(turnId === undefined || followUp.turnId === turnId)
			)
				hold(followUp);
		},
		holdOtherThreads(projectId, threadId) {
			const selected = keyOf(projectId, threadId);
			for (const [key, entry] of entries)
				if (
					key !== selected &&
					entry.projectId === projectId &&
					entry.followUp?.status === 'armed'
				)
					hold(entry.followUp);
		},
		holdProject(projectId) {
			for (const entry of entries.values())
				if (entry.projectId === projectId && entry.followUp?.status === 'armed')
					hold(entry.followUp);
		},
		holdAll() {
			for (const entry of entries.values())
				if (entry.followUp?.status === 'armed') hold(entry.followUp);
		},
		clearThread(projectId, threadId) {
			removeThread(keyOf(projectId, threadId));
		},
		clearProject(projectId) {
			for (const [key, entry] of entries)
				if (entry.projectId === projectId) removeThread(key);
		},
		dispose() {
			entries.clear();
			storedBytes = 0;
		},
	};
}
