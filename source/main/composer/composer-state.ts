import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type ClaimFollowUpResult,
	type ComposerRequests,
	type ComposerThreadState,
	MAX_COMPOSER_BYTES,
	MAX_COMPOSER_THREADS,
	MAX_FOLLOW_UP_LENGTH,
} from '@/shared/composer';

export interface ComposerStateOptions {
	hasThread(projectId: string, threadId: string): boolean;
	isThreadMutable(projectId: string, threadId: string): boolean;
	activeTurnId(projectId: string, threadId: string): string | null;
	isProjectBusy(projectId: string, excludeThreadId: string): boolean;
}

export interface ComposerStateService {
	get(request: ComposerRequests['get']): ComposerThreadState;
	queueFollowUp(
		request: ComposerRequests['queueFollowUp'],
	): ComposerThreadState;
	clearFollowUp(
		request: ComposerRequests['clearFollowUp'],
	): ComposerThreadState;
	claimFollowUp(
		request: ComposerRequests['claimFollowUp'],
	): ClaimFollowUpResult;
	onTurnEndedNatural(projectId: string, threadId: string, turnId: string): void;
	// Without a turn id, every armed follow-up of the thread is held.
	onTurnInterrupted(projectId: string, threadId: string, turnId?: string): void;
	holdProject(projectId: string): void;
	holdAll(): void;
	clearThread(projectId: string, threadId: string): void;
	clearProject(projectId: string): void;
	dispose(): void;
}

// Memory only: the text is never written to disk or to a log.
interface Entry {
	projectId: string;
	threadId: string;
	text: string;
	bytes: number;
	status: 'armed' | 'held';
	turnId: string | null;
	completedTurnId: string | null;
}

function keyOf(projectId: string, threadId: string): string {
	return `${projectId}\u0000${threadId}`;
}

function viewOf(entry: Entry | undefined): ComposerThreadState {
	return {followUp: entry ? {text: entry.text, status: entry.status} : null};
}

export function createComposerStateService(
	options: ComposerStateOptions,
): ComposerStateService {
	const entries = new Map<string, Entry>();
	let storedBytes = 0;

	const remove = (key: string) => {
		const entry = entries.get(key);
		if (!entry) return;
		storedBytes -= entry.bytes;
		entries.delete(key);
	};
	const hold = (entry: Entry) => {
		entry.status = 'held';
		entry.turnId = null;
		entry.completedTurnId = null;
	};
	const requireThread = (projectId: string, threadId: string) => {
		if (!options.hasThread(projectId, threadId))
			throw new IpcFailure('NOT_FOUND', 'Thread not found');
	};
	// A claim waits for this thread's turn and any other turn in the project.
	const isBusy = (projectId: string, threadId: string) =>
		options.activeTurnId(projectId, threadId) !== null ||
		options.isProjectBusy(projectId, threadId);

	return {
		get({projectId, threadId}) {
			return viewOf(entries.get(keyOf(projectId, threadId)));
		},
		queueFollowUp({projectId, threadId, text: draft}) {
			requireThread(projectId, threadId);
			if (!options.isThreadMutable(projectId, threadId))
				throw new IpcFailure('DENIED', 'This thread is view-only');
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
			const previous = entries.get(key);
			if (!previous && entries.size >= MAX_COMPOSER_THREADS)
				throw new IpcFailure('LIMIT', 'Too many threads have a follow-up');
			// A replacement adds only the bytes it changes.
			const bytes = Buffer.byteLength(text);
			if (storedBytes - (previous?.bytes ?? 0) + bytes > MAX_COMPOSER_BYTES)
				throw new IpcFailure('LIMIT', 'Too much follow-up text is held');
			const turnId = options.activeTurnId(projectId, threadId);
			remove(key);
			const entry: Entry = {
				projectId,
				threadId,
				text,
				bytes,
				status: turnId === null ? 'held' : 'armed',
				turnId,
				completedTurnId: null,
			};
			entries.set(key, entry);
			storedBytes += bytes;
			return viewOf(entry);
		},
		clearFollowUp({projectId, threadId}) {
			remove(keyOf(projectId, threadId));
			return viewOf(undefined);
		},
		claimFollowUp({projectId, threadId, mode}) {
			requireThread(projectId, threadId);
			const key = keyOf(projectId, threadId);
			const entry = entries.get(key);
			if (
				!entry ||
				!options.isThreadMutable(projectId, threadId) ||
				isBusy(projectId, threadId)
			)
				return {claimed: false, state: viewOf(entry)};
			const released =
				mode === 'manual' ||
				(entry.status === 'armed' &&
					entry.completedTurnId !== null &&
					entry.completedTurnId === entry.turnId);
			if (!released) return {claimed: false, state: viewOf(entry)};
			remove(key);
			return {claimed: true, text: entry.text, state: viewOf(undefined)};
		},
		onTurnEndedNatural(projectId, threadId, turnId) {
			const entry = entries.get(keyOf(projectId, threadId));
			if (entry && entry.turnId === turnId) entry.completedTurnId = turnId;
		},
		onTurnInterrupted(projectId, threadId, turnId) {
			const entry = entries.get(keyOf(projectId, threadId));
			if (
				entry &&
				entry.status === 'armed' &&
				(turnId === undefined || entry.turnId === turnId)
			)
				hold(entry);
		},
		holdProject(projectId) {
			for (const entry of entries.values())
				if (entry.projectId === projectId && entry.status === 'armed')
					hold(entry);
		},
		holdAll() {
			for (const entry of entries.values())
				if (entry.status === 'armed') hold(entry);
		},
		clearThread(projectId, threadId) {
			remove(keyOf(projectId, threadId));
		},
		clearProject(projectId) {
			for (const [key, entry] of entries)
				if (entry.projectId === projectId) remove(key);
		},
		dispose() {
			entries.clear();
			storedBytes = 0;
		},
	};
}
