import type {TurnFileSnapshot} from '@/main/git/turn-snapshots';
import type {ProjectEvent} from '@/shared/ipc';
import type {TurnCommit, TurnReview} from '@/shared/review';

// Only tool kinds that change a file count as touching it. Reads and searches
// also carry locations, but labelling them would send the user to unchanged files.
const EDITING = new Set(['edit', 'delete', 'move']);
const MAX_TOUCHED = 500;

export interface TrackerOptions {
	head(projectId: string): Promise<string | null>;
	commits(
		projectId: string,
		before: string | null,
		after: string | null,
	): Promise<TurnCommit[]>;
	// A path as the agent reported it, as a project-relative path, or undefined.
	relative(projectId: string, reported: string): string | undefined;
	capture?(
		projectId: string,
		paths: readonly string[],
	): Promise<ReadonlyMap<string, TurnFileSnapshot>>;
	changed(projectId: string): void;
}

// Honest last-turn labelling (GIT-05, GIT-12): which files tool calls edited and
// which commits appeared while the turn ran. It does not claim to know more:
// files changed by a shell command are shown by Git but not labelled.
export class TurnTracker {
	private readonly turns = new Map<string, TurnReview>();
	// Memory-only end-of-turn copies for the latest turn of each project (GIT-09).
	private readonly snapshots = new Map<
		string,
		ReadonlyMap<string, TurnFileSnapshot>
	>();
	private readonly pendingSnapshots = new Map<
		string,
		{
			turn: TurnReview;
			promise: Promise<ReadonlyMap<string, TurnFileSnapshot>>;
		}
	>();
	// What a turn replaces, and whether it ever produced an event, so a prompt
	// refused before it started leaves the earlier labels in place.
	private readonly started = new Map<
		string,
		{
			previous: TurnReview | undefined;
			previousSnapshots: ReadonlyMap<string, TurnFileSnapshot> | undefined;
			events: number;
			editing: Set<string>;
		}
	>();

	constructor(private readonly options: TrackerOptions) {}

	// The turn is registered at once, so edits reported while HEAD is still being
	// read are not missed; the HEAD lookup then runs beside the prompt, never
	// ahead of it. False when a turn is already running here: that turn keeps
	// its record.
	async begin(projectId: string, threadId: string): Promise<boolean> {
		if (this.turns.get(projectId)?.running) return false;
		const review: TurnReview = {
			threadId,
			running: true,
			touched: [],
			headBefore: null,
			headAfter: null,
			commits: [],
		};
		this.started.set(projectId, {
			previous: this.turns.get(projectId),
			previousSnapshots: this.snapshots.get(projectId),
			events: 0,
			editing: new Set(),
		});
		this.turns.set(projectId, review);
		this.snapshots.delete(projectId);
		this.pendingSnapshots.delete(projectId);
		this.options.changed(projectId);
		const head = await this.options.head(projectId).catch(() => null);
		if (this.turns.get(projectId) === review) review.headBefore = head;
		return true;
	}

	observe(event: ProjectEvent): void {
		if (event.type !== 'turn' || event.replay) return;
		const turn = this.turns.get(event.projectId);
		if (!turn?.running || turn.threadId !== event.threadId) return;
		const begun = this.started.get(event.projectId);
		if (begun) begun.events++;
		let added = false;
		for (const update of event.events) {
			if (update.type !== 'tool') continue;
			const editing = update.toolKind
				? EDITING.has(update.toolKind)
				: begun?.editing.has(update.id);
			if (!editing) {
				begun?.editing.delete(update.id);
				continue;
			}
			if (begun && begun.editing.size < MAX_TOUCHED && update.id.length <= 512)
				begun.editing.add(update.id);
			for (const location of update.details?.locations ?? []) {
				const path = this.options.relative(event.projectId, location.path);
				if (
					path &&
					!turn.touched.includes(path) &&
					turn.touched.length < MAX_TOUCHED
				) {
					turn.touched.push(path);
					added = true;
				}
			}
		}
		if (added) this.options.changed(event.projectId);
	}

	async end(
		projectId: string,
		threadId: string,
		succeeded: boolean,
		preDispatch = false,
	): Promise<void> {
		const turn = this.turns.get(projectId);
		if (!turn?.running || turn.threadId !== threadId) return;
		const begun = this.started.get(projectId);
		this.started.delete(projectId);
		if (
			!succeeded &&
			(preDispatch || (!begun?.events && !turn.touched.length))
		) {
			if (begun?.previous) {
				this.turns.set(projectId, begun.previous);
				if (begun.previousSnapshots)
					this.snapshots.set(projectId, begun.previousSnapshots);
			} else {
				this.turns.delete(projectId);
			}
			this.options.changed(projectId);
			return;
		}
		turn.running = false;
		const capturePromise =
			turn.touched.length > 0 && this.options.capture
				? this.options
						.capture(projectId, [...turn.touched])
						.catch(() => new Map<string, TurnFileSnapshot>())
				: undefined;
		if (capturePromise) {
			this.pendingSnapshots.set(projectId, {turn, promise: capturePromise});
		}
		const [captured, headAfter] = await Promise.all([
			capturePromise,
			this.options.head(projectId).catch(() => null),
		]);
		if (this.pendingSnapshots.get(projectId)?.turn === turn) {
			this.pendingSnapshots.delete(projectId);
		}
		if (this.turns.get(projectId) !== turn) return;
		if (captured) this.snapshots.set(projectId, captured);
		turn.headAfter = headAfter;
		turn.commits = await this.options
			.commits(projectId, turn.headBefore, turn.headAfter)
			.catch(() => []);
		if (this.turns.get(projectId) !== turn) return;
		this.options.changed(projectId);
	}

	async snapshot(
		projectId: string,
		path: string,
	): Promise<TurnFileSnapshot | undefined> {
		const pending = this.pendingSnapshots.get(projectId);
		if (pending) {
			const captured = await pending.promise;
			if (this.turns.get(projectId) === pending.turn) return captured.get(path);
		}
		return this.snapshots.get(projectId)?.get(path);
	}

	latest(projectId: string): TurnReview | null {
		const turn = this.turns.get(projectId);
		return turn ? structuredClone(turn) : null;
	}

	forget(projectId: string): void {
		this.turns.delete(projectId);
		this.snapshots.delete(projectId);
		this.pendingSnapshots.delete(projectId);
		this.started.delete(projectId);
	}

	clear(): void {
		this.turns.clear();
		this.snapshots.clear();
		this.pendingSnapshots.clear();
		this.started.clear();
	}
}
