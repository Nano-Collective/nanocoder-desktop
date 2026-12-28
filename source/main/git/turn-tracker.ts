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

interface TrackedTurn {
	review: TurnReview;
	headBefore: Promise<string | null>;
	events: number;
	editing: Set<string>;
	snapshots?: Promise<ReadonlyMap<string, TurnFileSnapshot>>;
}

// Insertion order follows starts and finishes. Each thread owns its live record;
// the null key holds just the most recent completion and its snapshots (GIT-05).
export class TurnTracker {
	private readonly turns = new Map<string, Map<string | null, TrackedTurn>>();

	constructor(private readonly options: TrackerOptions) {}

	begin(projectId: string, threadId: string): boolean {
		const turns =
			this.turns.get(projectId) ?? new Map<string | null, TrackedTurn>();
		if (turns.has(threadId)) return false;
		const review: TurnReview = {
			threadId,
			running: true,
			touched: [],
			headBefore: null,
			headAfter: null,
			commits: [],
		};
		turns.set(threadId, {
			review,
			headBefore: this.options.head(projectId).catch(() => null),
			events: 0,
			editing: new Set(),
		});
		this.turns.set(projectId, turns);
		this.options.changed(projectId);
		return true;
	}

	observe(event: ProjectEvent): void {
		if (event.type !== 'turn' || event.replay) return;
		const begun = this.turns.get(event.projectId)?.get(event.threadId);
		if (!begun) return;
		const turn = begun.review;
		begun.events++;
		let added = false;
		for (const update of event.events) {
			if (update.type !== 'tool') continue;
			const editing = update.toolKind
				? EDITING.has(update.toolKind)
				: begun.editing.has(update.id);
			if (!editing) {
				begun.editing.delete(update.id);
				continue;
			}
			if (begun.editing.size < MAX_TOUCHED && update.id.length <= 512)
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
		const turns = this.turns.get(projectId);
		const begun = turns?.get(threadId);
		if (!turns || !begun) return;
		turns.delete(threadId);
		if (!succeeded && (preDispatch || !begun.events)) {
			if (!turns.size) this.turns.delete(projectId);
			this.options.changed(projectId);
			return;
		}
		const turn = begun.review;
		turn.running = false;
		turns.delete(null);
		turns.set(null, begun);
		if (turn.touched.length && this.options.capture)
			begun.snapshots = this.options
				.capture(projectId, [...turn.touched])
				.catch(() => new Map<string, TurnFileSnapshot>());
		const [before, after] = await Promise.all([
			begun.headBefore,
			this.options.head(projectId).catch(() => null),
			begun.snapshots,
		]);
		if (this.turns.get(projectId)?.get(null) !== begun) return;
		turn.headBefore = before;
		turn.headAfter = after;
		turn.commits = await this.options
			.commits(projectId, before, after)
			.catch(() => []);
		if (this.turns.get(projectId)?.get(null) === begun)
			this.options.changed(projectId);
	}

	private current(projectId: string) {
		return [...(this.turns.get(projectId)?.values() ?? [])].at(-1);
	}

	async snapshot(
		projectId: string,
		path: string,
	): Promise<TurnFileSnapshot | undefined> {
		const turn = this.current(projectId);
		return (await turn?.snapshots)?.get(path);
	}

	latest(projectId: string): TurnReview | null {
		return structuredClone(this.current(projectId)?.review ?? null);
	}

	forget(projectId: string): void {
		this.turns.delete(projectId);
	}

	clear(): void {
		this.turns.clear();
	}
}
