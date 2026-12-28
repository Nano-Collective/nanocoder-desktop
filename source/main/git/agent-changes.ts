import {relativeSegments} from '@/main/files/safe-path';
import type {TurnFileSnapshot} from '@/main/git/turn-snapshots';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	baselineFor,
	type TimelineEntry,
	type TimelineRead,
} from '@/main/nanocoder/timeline';
import type {
	AgentDiff,
	AgentDiffMode,
	ReviewDiff,
	TurnReview,
} from '@/shared/review';

export interface AgentSnapshots {
	list(): Promise<TimelineEntry[]>;
	read(checkpointId: string, path: string): Promise<TimelineRead>;
}

export interface AgentChangesOptions {
	tracker: {
		latest(projectId: string): TurnReview | null;
		snapshot(
			projectId: string,
			path: string,
		): Promise<TurnFileSnapshot | undefined> | TurnFileSnapshot | undefined;
	};
	gate(projectId: string): {enabled: boolean; reason: string | null};
	// The live Nanocoder session of the thread that ran the turn, when there is one.
	snapshots(projectId: string, threadId: string): AgentSnapshots | undefined;
	compare(
		projectId: string,
		path: string,
		before: string | null,
	): Promise<ReviewDiff>;
	compareText(
		projectId: string,
		path: string,
		before: string | null,
		after: string | null,
	): Promise<ReviewDiff>;
	changedSinceTurn(
		projectId: string,
		path: string,
		snapshot: TurnFileSnapshot,
	): Promise<boolean>;
}

// Shows only what the agent changed in a file by comparing Nanocoder's pre-edit
// snapshot with the in-memory end-of-turn copy (GIT-09), or against the live file
// on disk when explicitly requested. Falls back to Git's full diff with a reason (GIT-10).
export class AgentChangesService {
	constructor(private readonly options: AgentChangesOptions) {}

	availability(projectId: string): {enabled: boolean; reason: string | null} {
		return this.options.gate(projectId);
	}

	async diff(request: {
		projectId: string;
		path: string;
		mode?: AgentDiffMode;
	}): Promise<AgentDiff> {
		const {projectId, path, mode = 'agent'} = request;
		if (relativeSegments(path).length === 0)
			throw new IpcFailure('VALIDATION', 'Choose a file to compare');
		const fallback = (reason: string): AgentDiff => ({
			path,
			kind: 'fallback',
			reason,
		});
		const gate = this.options.gate(projectId);
		if (!gate.enabled)
			return fallback(gate.reason ?? 'Agent changes are unavailable.');
		const turn = this.options.tracker.latest(projectId);
		if (!turn) return fallback('There has been no turn in this project yet.');
		if (turn.running)
			return fallback(
				'The agent is still working, so every change in the file is shown.',
			);
		if (!turn.touched.includes(path))
			return fallback(
				'The last turn did not edit this file through a tool call, so every change is shown.',
			);
		const snapshots = this.options.snapshots(projectId, turn.threadId);
		if (!snapshots)
			return fallback(
				'Nanocoder no longer has this chat open, so it has no snapshots to read.',
			);
		const captured = this.options.tracker.snapshot(projectId, path);
		let entries: TimelineEntry[];
		try {
			entries = await snapshots.list();
		} catch {
			return fallback('Nanocoder could not list its snapshots.');
		}
		const baseline = baselineFor(entries, path);
		if (!baseline)
			return fallback(
				'Nanocoder took no snapshot of this file, for example when a shell command changed it.',
			);
		let before: string | null = null;
		if (!baseline.created) {
			let read: TimelineRead;
			try {
				read = await snapshots.read(baseline.entry.id, path);
			} catch {
				return fallback('Nanocoder could not read its snapshot of this file.');
			}
			if (read.kind === 'unavailable')
				return fallback(
					`Nanocoder has no earlier copy of this file${read.reason ? `: ${read.reason}` : '.'}`,
				);
			before = read.kind === 'text' ? read.content : null;
		}
		const after = await captured;
		const hasAuthoritativeAfter =
			after?.kind === 'text' || after?.kind === 'missing';

		if (mode === 'live') {
			const [compared, changedSinceTurn] = await Promise.all([
				this.options.compare(projectId, path, before),
				hasAuthoritativeAfter
					? this.options.changedSinceTurn(projectId, path, after)
					: Promise.resolve(true),
			]);
			switch (compared.kind) {
				case 'text':
					return {
						path,
						kind: 'text',
						diff: compared.diff,
						added: compared.added,
						removed: compared.removed,
						changedSinceTurn,
					};
				case 'none':
					return {
						path,
						kind: 'none',
						reason: 'There are no net changes since the pre-turn snapshot.',
						changedSinceTurn,
					};
				default:
					return fallback(compared.reason);
			}
		}

		if (!after)
			return fallback(
				'An end-of-turn copy of this file is unavailable, so every change is shown.',
			);
		if (after.kind !== 'text' && after.kind !== 'missing')
			return fallback(after.reason);

		const [compared, changedSinceTurn] = await Promise.all([
			this.options.compareText(
				projectId,
				path,
				before,
				after.kind === 'text' ? after.content : null,
			),
			this.options.changedSinceTurn(projectId, path, after),
		]);
		switch (compared.kind) {
			case 'text':
				return {
					path,
					kind: 'text',
					diff: compared.diff,
					added: compared.added,
					removed: compared.removed,
					changedSinceTurn,
				};
			case 'none':
				return {
					path,
					kind: 'none',
					reason: compared.reason,
					changedSinceTurn,
				};
			default:
				return fallback(compared.reason);
		}
	}
}
