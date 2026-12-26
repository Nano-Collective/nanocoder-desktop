import {z} from 'zod';
import type {ThreadInfo} from '@/shared/ipc';

const markSchema = z.object({
	pinned: z.boolean().optional(),
	never: z.boolean().optional(),
	unread: z.boolean().optional(),
	turn: z.union([z.literal('running'), z.iso.datetime()]).optional(),
	resumed: z.number().optional(),
	quiet: z
		.object({activity: z.string(), until: z.number().optional()})
		.optional(),
});
const organisationSchema = z.object({
	rule: z.object({
		enabled: z.boolean(),
		days: z.number().int().min(1).max(90),
		excluded: z.array(z.string()),
	}),
	marks: z.record(z.string(), markSchema),
});
export type SidebarMark = z.infer<typeof markSchema>;
type Organisation = z.infer<typeof organisationSchema>;
export type AutoRule = Organisation['rule'];

export function recordThreadState(
	state: Organisation,
	thread: ThreadInfo,
): Organisation {
	const mark = state.marks[thread.id];
	const turn =
		thread.runState === 'running' || thread.runState === 'waiting-approval'
			? 'running'
			: thread.runState === 'ready'
				? mark?.turn === 'running'
					? thread.lastActivityAt
					: mark?.turn
				: undefined;
	if (turn === mark?.turn) return state;
	return {...state, marks: {...state.marks, [thread.id]: {...mark, turn}}};
}

export function reconcileMarks(
	state: Organisation,
	lists: ReadonlyMap<string, ThreadInfo[]>,
	selected: string | null,
	now: number,
): Organisation {
	let marks = state.marks;
	for (const threads of lists.values()) {
		for (const thread of threads) {
			const id = thread.id;
			const mark = marks[id];
			const running =
				thread.runState === 'running' || thread.runState === 'waiting-approval';
			const unread = running || (id !== selected && !!mark?.unread);
			const wake =
				mark?.quiet &&
				(id === selected ||
					running ||
					mark.quiet.activity !== thread.lastActivityAt ||
					(mark.quiet.until !== undefined && mark.quiet.until <= now));
			if (!wake && unread === !!mark?.unread) continue;
			if (marks === state.marks) marks = {...marks};
			marks[id] = {
				...mark,
				unread,
				...(wake && {quiet: undefined, resumed: now}),
			};
		}
	}
	return marks === state.marks ? state : {...state, marks};
}

export function readOrganisation(raw: string | null): Organisation {
	try {
		const state = organisationSchema.parse(JSON.parse(raw ?? ''));
		for (const mark of Object.values(state.marks))
			if (mark.turn === 'running') delete mark.turn;
		return state;
	} catch {
		return {rule: {enabled: false, days: 7, excluded: []}, marks: {}};
	}
}

export function organiseThread(
	thread: ThreadInfo,
	mark: SidebarMark,
	now: number,
	selected: boolean,
	draft: boolean,
	atRisk: boolean,
) {
	const unsent = draft || !!thread.hasUnsentWork;
	const indicator =
		thread.runState === 'ready' && mark.turn === thread.lastActivityAt
			? ('completed' as const)
			: thread.runState === 'running' ||
					thread.runState === 'waiting-approval' ||
					thread.runState === 'failed'
				? thread.runState
				: undefined;
	const canSettle =
		thread.archiveState === 'active' &&
		thread.runState === 'ready' &&
		!selected &&
		!unsent &&
		!atRisk &&
		!mark.pinned &&
		!mark.unread;
	const quiet =
		canSettle &&
		mark.quiet?.activity === thread.lastActivityAt &&
		(mark.quiet.until === undefined || mark.quiet.until > now)
			? mark.quiet
			: undefined;
	const section = mark.pinned
		? 'Pinned'
		: quiet
			? quiet.until
				? 'Snoozed'
				: 'Settled'
			: thread.runState === 'running'
				? 'Working'
				: 'Active';
	return {
		thread,
		mark,
		section,
		canSettle,
		selected,
		unsent,
		quiet,
		indicator,
	} as const;
}

export type SidebarRow = ReturnType<typeof organiseThread>;

export function autoCandidates(
	rows: readonly SidebarRow[],
	rule: AutoRule,
	now: number,
) {
	if (!rule.enabled) return [];
	const cutoff = now - rule.days * 86_400_000;
	return rows.filter(
		({thread, canSettle, mark, section}) =>
			canSettle &&
			section === 'Active' &&
			!mark.quiet &&
			!mark.never &&
			!rule.excluded.includes(thread.projectId) &&
			Math.max(Date.parse(thread.lastActivityAt), mark.resumed ?? 0) < cutoff,
	);
}
