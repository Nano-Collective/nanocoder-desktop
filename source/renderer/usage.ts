import type {Transcript} from '@/renderer/transcript';
import type {StreamUsage} from '@/shared/ipc';
import {
	localDay,
	type UsageHistory,
	type UsageRow,
	type UsageSelection,
	usageAmounts,
} from '@/shared/usage';

export const dimensions = ['Provider', 'Model', 'Thread'] as const;
export type Dimension = (typeof dimensions)[number];
export type RangeDays = 7 | 30;

export function tokenCount(value: number | null) {
	if (value === null) return '—';
	if (value < 1_000) return String(value);
	const [unit, suffix] =
		value >= 1_000_000_000
			? [1_000_000_000, 'B']
			: value >= 1_000_000
				? [1_000_000, 'M']
				: [1_000, 'K'];
	return `${Math.floor(value / (unit / 100)) / 100}${suffix}`;
}

function totals(rows: UsageRow[]) {
	let reports = 0,
		priced = 0,
		tokens = 0,
		estimate = 0;
	for (const row of rows) {
		if (row.tokens !== null) {
			reports++;
			tokens += row.tokens;
		}
		if (row.estimate !== null) {
			priced++;
			estimate += row.estimate;
		}
	}
	return {
		turns: rows.length,
		reports,
		priced,
		tokens: reports || !rows.length ? tokens : null,
		estimate: priced || !rows.length ? estimate : null,
	};
}

function groupBy<K>(rows: UsageRow[], keyFor: (row: UsageRow) => K) {
	const groups = new Map<K, UsageRow[]>();
	for (const row of rows) {
		const key = keyFor(row);
		const group = groups.get(key);
		if (group) group.push(row);
		else groups.set(key, [row]);
	}
	return groups;
}

export function activity(rows: UsageRow[], today: number, range: RangeDays) {
	const dates = Array.from({length: range}, (_, index) =>
		localDay(today, index - range + 1),
	);
	const end = localDay(today, 1);
	const selected = rows.filter(row => row.at >= dates[0] && row.at < end);
	const byDay = groupBy(selected, row => localDay(row.at));
	const days = dates.map(at => ({at, ...totals(byDay.get(at) ?? [])}));
	return {
		...totals(selected),
		rows: selected,
		threads: new Set(selected.map(row => row.threadId)).size,
		days,
		active: byDay.size,
		peak: Math.max(...days.map(day => day.tokens ?? 0)),
	};
}

export function profileDay(history: UsageHistory, at: number) {
	const start = localDay(at);
	const end = localDay(at, 1);
	const rows = history.rows.filter(row => row.at >= start && row.at < end);
	const hours = groupBy(rows, row => new Date(row.at).getHours());
	return {
		...totals(rows),
		threads: new Set(rows.map(row => row.threadId)).size,
		limited: history.truncated && (history.rows.at(-1)?.at ?? 0) >= start,
		hours: Array.from({length: 24}, (_, hour) => totals(hours.get(hour) ?? [])),
	};
}

export function breakdown(rows: UsageRow[], dimension: Dimension) {
	const groups = groupBy(rows, row =>
		dimension === 'Thread'
			? row.threadId
			: JSON.stringify(
					dimension === 'Model' ? [row.provider, row.model] : [row.provider],
				),
	);
	return Array.from(groups, ([key, group]) => {
		const {provider, model, title} = group[0];
		const label =
			dimension === 'Thread'
				? title
				: dimension === 'Provider'
					? provider
					: model;
		return {
			key,
			label: label ?? 'Unknown',
			provider,
			rows: group,
			...totals(group),
		};
	}).sort(
		(a, b) =>
			(b.tokens ?? -1) - (a.tokens ?? -1) ||
			b.turns - a.turns ||
			a.label.localeCompare(b.label),
	);
}

export function threadReports(transcript: Transcript) {
	const prompts: (UsageSelection & {usage?: StreamUsage})[] = [];
	let tools = 0;
	for (const item of transcript.items) {
		if (item.kind === 'tool' && !item.approvalOnly) tools++;
		if (item.kind === 'user')
			prompts.push({
				provider: item.selection?.provider ?? null,
				model: item.selection?.model ?? null,
			});
		const current = prompts.at(-1);
		if (current && item.metadata?.usage)
			current.usage = {...current.usage, ...item.metadata.usage};
	}
	const turns = prompts.map((prompt, index) => ({
		...prompt,
		...usageAmounts(prompt.usage),
		hasReport: Object.values(prompt.usage ?? {}).some(value => value > 0),
		index: index + 1,
	}));
	const reported = turns.filter(turn => turn.hasReport);
	return {tools, turns, reports: reported.length, latest: reported.at(-1)};
}
