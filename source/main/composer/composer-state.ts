import {randomUUID} from 'node:crypto';
import type {
	MarkdownQuoteHost,
	MarkdownQuoteRequest,
} from '@/main/composer/markdown-quote-host';
import {
	createMarkdownQuoteMatcher,
	type MarkdownQuoteMatcher,
} from '@/main/composer/markdown-text';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ClaimFollowUpResult,
	type ClaimStashResult,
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
} from '@/shared/composer';

export interface ComposerStateOptions {
	markdownQuoteHost?: MarkdownQuoteHost;
	hasThread(projectId: string, threadId: string): boolean;
	isThreadMutable(projectId: string, threadId: string): boolean;
	activeTurnId(projectId: string, threadId: string): string | null;
	isProjectBusy(projectId: string, excludeThreadId: string): boolean;
	getAssistantMessage(
		projectId: string,
		threadId: string,
		rowKey: string,
	): string | undefined;
}

export interface CitationReservation {
	readonly projectId: string;
	readonly threadId: string;
	readonly token: string;
	readonly ids: readonly string[];
}

export interface FollowUpReservation {
	readonly projectId: string;
	readonly threadId: string;
	readonly token: string;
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
	getFollowUpCitations(
		projectId: string,
		threadId: string,
		claim: FollowUpClaimToken,
		text: string,
		admittingTurnId?: string,
	): PassageCitation[] | null;
	reserveFollowUpClaim(
		projectId: string,
		threadId: string,
		claim: FollowUpClaimToken,
		text: string,
		admittingTurnId?: string,
	): {reservation: FollowUpReservation; citations: PassageCitation[]} | null;
	commitFollowUpReservation(reservation: FollowUpReservation): void;
	releaseFollowUpReservation(reservation: FollowUpReservation): void;
	addCitation(request: ComposerRequests['addCitation']): ComposerThreadState;
	addCitationAsync(
		request: ComposerRequests['addCitation'],
	): Promise<ComposerThreadState>;
	removeCitation(
		request: ComposerRequests['removeCitation'],
	): ComposerThreadState;
	resolveCitations(
		projectId: string,
		threadId: string,
		citationIds: readonly string[],
	): PassageCitation[] | null;
	reserveCitations(
		projectId: string,
		threadId: string,
		citationIds: readonly string[],
	): CitationReservation | null;
	commitCitationReservation(reservation: CitationReservation): void;
	releaseCitationReservation(reservation: CitationReservation): void;
	stashDraft(request: ComposerRequests['stashDraft']): ComposerThreadState;
	claimStash(request: ComposerRequests['claimStash']): ClaimStashResult;
	consumeStash(request: ComposerRequests['consumeStash']): ComposerThreadState;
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

interface CitationEntry extends PassageCitation {
	bytes: number;
	reservedToken: string | null;
}

interface FollowUpEntry {
	token: string;
	text: string;
	citations: CitationEntry[];
	bytes: number;
	status: 'armed' | 'held';
	turnId: string | null;
	completedTurnId: string | null;
	claimMode: FollowUpClaimToken['mode'] | null;
}

interface StashEntry extends DraftStash {
	bytes: number;
	claimToken: string | null;
}

// Memory only: drafts, follow-ups, citations and stashes never touch disk or logs.
interface ThreadEntry {
	projectId: string;
	followUp: FollowUpEntry | null;
	reservedFollowUp: {token: string; entry: FollowUpEntry} | null;
	citations: CitationEntry[];
	stashes: StashEntry[];
	bytes: number;
}

function keyOf(projectId: string, threadId: string): string {
	return `${projectId}\u0000${threadId}`;
}

function toPassageCitation({
	id,
	rowKey,
	quote,
	comment,
}: CitationEntry): PassageCitation {
	return comment !== undefined
		? {id, rowKey, quote, comment}
		: {id, rowKey, quote};
}

function viewOf(entry: ThreadEntry | undefined): ComposerThreadState {
	if (!entry) return {followUp: null, citations: [], stashes: []};
	return {
		followUp: entry.followUp
			? {
					text: entry.followUp.text,
					status: entry.followUp.status,
					...(entry.followUp.citations.length > 0
						? {citationCount: entry.followUp.citations.length}
						: {}),
				}
			: null,
		citations: entry.citations
			.filter(item => item.reservedToken === null)
			.map(toPassageCitation),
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

const MAX_CACHED_ROW_MATCHERS = 8;

function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/gu, ' ').trim();
}

export function createComposerStateService(
	options: ComposerStateOptions,
): ComposerStateService {
	const entries = new Map<string, ThreadEntry>();
	// Bounded LRU of lazy Markdown quote matchers per (project, thread, rowKey)
	// so repeated citations on large assistant replies avoid reparsing.
	const rowMatchers = new Map<
		string,
		{projectId: string; threadId: string; matcher: MarkdownQuoteMatcher}
	>();
	let storedBytes = 0;

	const clearRowMatchersForThread = (projectId: string, threadId: string) => {
		for (const [cacheKey, cached] of rowMatchers) {
			if (cached.projectId === projectId && cached.threadId === threadId)
				rowMatchers.delete(cacheKey);
		}
	};
	const clearRowMatchersForProject = (projectId: string) => {
		for (const [cacheKey, cached] of rowMatchers) {
			if (cached.projectId === projectId) rowMatchers.delete(cacheKey);
		}
	};
	const getQuoteMatcher = (
		projectId: string,
		threadId: string,
		rowKey: string,
		assistantText: string,
	): MarkdownQuoteMatcher => {
		const cacheKey = `${projectId}\u0000${threadId}\u0000${rowKey}`;
		const existing = rowMatchers.get(cacheKey);
		if (existing && existing.matcher.source === assistantText) {
			rowMatchers.delete(cacheKey);
			rowMatchers.set(cacheKey, existing);
			return existing.matcher;
		}
		const matcher = createMarkdownQuoteMatcher(assistantText);
		rowMatchers.delete(cacheKey);
		rowMatchers.set(cacheKey, {projectId, threadId, matcher});
		while (rowMatchers.size > MAX_CACHED_ROW_MATCHERS) {
			const oldest = rowMatchers.keys().next().value;
			if (oldest === undefined) break;
			rowMatchers.delete(oldest);
		}
		return matcher;
	};
	const quoteMatchesAssistantMessage = (
		projectId: string,
		threadId: string,
		rowKey: string,
		assistantText: string,
		quote: string,
	): boolean => {
		const target = normalizeWhitespace(quote);
		if (target.length === 0) return false;
		return getQuoteMatcher(projectId, threadId, rowKey, assistantText).matches(
			target,
		);
	};
	const quoteMatchesAssistantMessageAsync = async (
		projectId: string,
		threadId: string,
		rowKey: string,
		assistantText: string,
		quote: string,
	): Promise<boolean> => {
		const target = normalizeWhitespace(quote);
		if (target.length === 0) return false;
		if (options.markdownQuoteHost) {
			return options.markdownQuoteHost.matches({
				projectId,
				threadId,
				rowKey,
				markdown: assistantText,
				quote: target,
			} satisfies MarkdownQuoteRequest);
		}
		return getQuoteMatcher(
			projectId,
			threadId,
			rowKey,
			assistantText,
		).matchesAsync(target);
	};

	const pruneIfEmpty = (key: string) => {
		const entry = entries.get(key);
		if (
			entry &&
			entry.followUp === null &&
			entry.reservedFollowUp === null &&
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
				reservedFollowUp: null,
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

	const matchUnreservedCitations = (
		entry: ThreadEntry | undefined,
		citationIds: readonly string[],
	): CitationEntry[] | null => {
		if (citationIds.length === 0) return [];
		if (!entry) return null;
		const byId = new Map(entry.citations.map(item => [item.id, item]));
		const seen = new Set<string>();
		const matched: CitationEntry[] = [];
		for (const id of citationIds) {
			if (seen.has(id)) return null;
			const stored = byId.get(id);
			if (!stored || stored.reservedToken !== null) return null;
			seen.add(id);
			matched.push(stored);
		}
		return matched;
	};

	const matchingFollowUp = (
		projectId: string,
		threadId: string,
		claim: FollowUpClaimToken,
		text: string,
		admittingTurnId?: string,
	): {key: string; entry: ThreadEntry; followUp: FollowUpEntry} | null => {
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
			return null;
		return {key, entry, followUp};
	};

	const prepareCitation = ({
		projectId,
		threadId,
		rowKey,
		quote,
		comment: rawComment,
	}: ComposerRequests['addCitation']) => {
		requireMutableThread(projectId, threadId);
		if (rowKey.trim().length === 0)
			throw new IpcFailure('VALIDATION', 'The cited message is missing');
		if (quote.trim().length === 0)
			throw new IpcFailure('VALIDATION', 'The cited passage is empty');
		if (quote.length > MAX_CITATION_QUOTE_LENGTH)
			throw new IpcFailure('LIMIT', 'The cited passage is too long');
		if (rawComment !== undefined && /[\r\n]/u.test(rawComment))
			throw new IpcFailure(
				'VALIDATION',
				'The citation comment must be a single line',
			);
		const trimmedComment = rawComment?.trim();
		const comment =
			trimmedComment && trimmedComment.length > 0 ? trimmedComment : undefined;
		if (comment && comment.length > MAX_CITATION_COMMENT_LENGTH)
			throw new IpcFailure('LIMIT', 'The citation comment is too long');
		const assistantText = options.getAssistantMessage(
			projectId,
			threadId,
			rowKey,
		);
		if (assistantText === undefined)
			throw new IpcFailure(
				'NOT_FOUND',
				'The cited assistant message was not found',
			);
		return {projectId, threadId, rowKey, quote, comment, assistantText};
	};
	const requireMatchingPassage = (matched: boolean) => {
		if (!matched)
			throw new IpcFailure(
				'VALIDATION',
				'The cited passage does not match that assistant message',
			);
	};
	const saveCitation = ({
		projectId,
		threadId,
		rowKey,
		quote,
		comment,
	}: ReturnType<typeof prepareCitation>) => {
		const key = keyOf(projectId, threadId);
		const existing = entries.get(key);
		// Count reserved and unreserved citations together so releasing a
		// pre-dispatch reservation can never exceed the IPC prompt limit.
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
			reservedToken: null,
		});
		entry.bytes += bytes;
		storedBytes += bytes;
		return viewOf(entry);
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
			const existing = entries.get(key);
			const previous = existing?.followUp ?? null;
			const textBytes = Buffer.byteLength(text);
			// Attached unreserved citations move atomically onto the queued follow-up;
			// their bytes are already counted in storedBytes.
			const boundCitations = existing
				? existing.citations.filter(item => item.reservedToken === null)
				: [];
			const boundBytes = boundCitations.reduce(
				(sum, item) => sum + item.bytes,
				0,
			);
			const delta = textBytes - (previous?.bytes ?? 0);
			ensureCapacity(
				key,
				delta,
				'Too many threads have composer items',
				'Too much composer text is held in memory',
			);
			const turnId = options.activeTurnId(projectId, threadId);
			const entry = getOrCreate(key, projectId);
			entry.citations = entry.citations.filter(
				item => item.reservedToken !== null,
			);
			entry.followUp = {
				token: randomUUID(),
				text,
				citations: boundCitations,
				bytes: textBytes + boundBytes,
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
			return (
				matchingFollowUp(projectId, threadId, claim, text, admittingTurnId) !==
				null
			);
		},
		getFollowUpCitations(projectId, threadId, claim, text, admittingTurnId) {
			const matched = matchingFollowUp(
				projectId,
				threadId,
				claim,
				text,
				admittingTurnId,
			);
			return matched ? matched.followUp.citations.map(toPassageCitation) : null;
		},
		reserveFollowUpClaim(projectId, threadId, claim, text, admittingTurnId) {
			const matched = matchingFollowUp(
				projectId,
				threadId,
				claim,
				text,
				admittingTurnId,
			);
			if (!matched || matched.entry.reservedFollowUp !== null) return null;
			const token = randomUUID();
			matched.entry.reservedFollowUp = {token, entry: matched.followUp};
			matched.entry.followUp = null;
			return {
				reservation: {projectId, threadId, token},
				citations: matched.followUp.citations.map(toPassageCitation),
			};
		},
		commitFollowUpReservation(reservation) {
			const key = keyOf(reservation.projectId, reservation.threadId);
			const entry = entries.get(key);
			if (!entry || entry.reservedFollowUp?.token !== reservation.token) return;
			entry.bytes -= entry.reservedFollowUp.entry.bytes;
			storedBytes -= entry.reservedFollowUp.entry.bytes;
			entry.reservedFollowUp = null;
			pruneIfEmpty(key);
		},
		releaseFollowUpReservation(reservation) {
			const key = keyOf(reservation.projectId, reservation.threadId);
			const entry = entries.get(key);
			if (!entry || entry.reservedFollowUp?.token !== reservation.token) return;
			const released = entry.reservedFollowUp.entry;
			entry.reservedFollowUp = null;
			if (entry.followUp === null) {
				hold(released);
				entry.followUp = released;
			} else {
				entry.bytes -= released.bytes;
				storedBytes -= released.bytes;
				pruneIfEmpty(key);
			}
		},
		addCitation(request) {
			const citation = prepareCitation(request);
			const {projectId, threadId, rowKey, assistantText, quote} = citation;
			requireMatchingPassage(
				quoteMatchesAssistantMessage(
					projectId,
					threadId,
					rowKey,
					assistantText,
					quote,
				),
			);
			return saveCitation(citation);
		},
		async addCitationAsync(request) {
			const citation = prepareCitation(request);
			const {projectId, threadId, rowKey, assistantText, quote} = citation;
			requireMatchingPassage(
				await quoteMatchesAssistantMessageAsync(
					projectId,
					threadId,
					rowKey,
					assistantText,
					quote,
				),
			);
			// An async match is valid only for the assistant row it inspected.
			requireMutableThread(projectId, threadId);
			if (
				options.getAssistantMessage(projectId, threadId, rowKey) !==
				assistantText
			)
				throw new IpcFailure(
					'VALIDATION',
					'The cited assistant message changed before the citation was saved',
				);
			return saveCitation(citation);
		},
		removeCitation({projectId, threadId, citationId}) {
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (entry) {
				const index = entry.citations.findIndex(
					item => item.id === citationId && item.reservedToken === null,
				);
				if (index >= 0) {
					const [removed] = entry.citations.splice(index, 1);
					entry.bytes -= removed.bytes;
					storedBytes -= removed.bytes;
					pruneIfEmpty(key);
				}
			}
			return viewOf(entries.get(key));
		},
		resolveCitations(projectId, threadId, citationIds) {
			if (citationIds.length === 0) return [];
			if (
				!options.hasThread(projectId, threadId) ||
				!options.isThreadMutable(projectId, threadId)
			)
				return null;
			const matched = matchUnreservedCitations(
				entries.get(keyOf(projectId, threadId)),
				citationIds,
			);
			return matched ? matched.map(toPassageCitation) : null;
		},
		reserveCitations(projectId, threadId, citationIds) {
			if (citationIds.length === 0)
				return {projectId, threadId, token: randomUUID(), ids: []};
			if (
				!options.hasThread(projectId, threadId) ||
				!options.isThreadMutable(projectId, threadId)
			)
				return null;
			const entry = entries.get(keyOf(projectId, threadId));
			const matched = matchUnreservedCitations(entry, citationIds);
			if (!entry || !matched) return null;
			const token = randomUUID();
			for (const item of matched) item.reservedToken = token;
			return {projectId, threadId, token, ids: matched.map(item => item.id)};
		},
		commitCitationReservation(reservation) {
			if (reservation.ids.length === 0) return;
			const key = keyOf(reservation.projectId, reservation.threadId);
			const entry = entries.get(key);
			if (!entry) return;
			const kept: CitationEntry[] = [];
			for (const item of entry.citations) {
				if (item.reservedToken === reservation.token) {
					entry.bytes -= item.bytes;
					storedBytes -= item.bytes;
				} else {
					kept.push(item);
				}
			}
			entry.citations = kept;
			pruneIfEmpty(key);
		},
		releaseCitationReservation(reservation) {
			if (reservation.ids.length === 0) return;
			const entry = entries.get(
				keyOf(reservation.projectId, reservation.threadId),
			);
			if (!entry) return;
			for (const item of entry.citations) {
				if (item.reservedToken === reservation.token) item.reservedToken = null;
			}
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
				claimToken: null,
			});
			entry.bytes += bytes;
			storedBytes += bytes;
			return viewOf(entry);
		},
		claimStash({projectId, threadId, stashId}) {
			requireMutableThread(projectId, threadId);
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (!entry || entry.stashes.length === 0)
				return {claimed: false, state: viewOf(entry)};
			let index = -1;
			if (stashId !== undefined) {
				index = entry.stashes.findIndex(item => item.id === stashId);
			} else if (entry.stashes.length === 1) {
				index = 0;
			}
			if (index < 0) return {claimed: false, state: viewOf(entry)};
			const target = entry.stashes[index];
			target.claimToken = randomUUID();
			return {
				claimed: true,
				stashId: target.id,
				claimToken: target.claimToken,
				text: target.text,
				state: viewOf(entry),
			};
		},
		consumeStash({projectId, threadId, stashId, claimToken}) {
			requireMutableThread(projectId, threadId);
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (entry) {
				const index = entry.stashes.findIndex(
					item => item.id === stashId && item.claimToken === claimToken,
				);
				if (index >= 0) {
					const [removed] = entry.stashes.splice(index, 1);
					entry.bytes -= removed.bytes;
					storedBytes -= removed.bytes;
					pruneIfEmpty(key);
				}
			}
			return viewOf(entries.get(key));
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
			clearRowMatchersForThread(projectId, threadId);
			options.markdownQuoteHost?.clearThread(projectId, threadId);
		},
		clearProject(projectId) {
			for (const [key, entry] of entries)
				if (entry.projectId === projectId) removeThread(key);
			clearRowMatchersForProject(projectId);
			options.markdownQuoteHost?.clearProject(projectId);
		},
		dispose() {
			entries.clear();
			rowMatchers.clear();
			storedBytes = 0;
			options.markdownQuoteHost?.dispose();
		},
	};
}
