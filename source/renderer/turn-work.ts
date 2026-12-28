import type {ToolItem} from '@/renderer/tool-activity';
import type {TranscriptItem} from '@/renderer/transcript';

export interface ActivityRow {
	index: number;
	tools?: ToolItem[];
	lookup?: boolean;
	answerText?: string;
}

interface WorkGroup {
	work: ActivityRow[];
	index: number;
	answer: number;
	label: string;
}

function workLabel(ms: number | undefined): string {
	if (ms === undefined) return 'Work details';
	const seconds = Math.floor(ms / 1000);
	if (seconds < 1) return 'Worked for <1s';
	const parts = [
		seconds >= 3600 && `${Math.floor(seconds / 3600)}h`,
		Math.floor(seconds / 60) % 60 && `${Math.floor(seconds / 60) % 60}m`,
		seconds % 60 && `${seconds % 60}s`,
	];
	return 'Worked for ' + parts.filter(Boolean).join(' ');
}

export function groupTurnWork(
	items: readonly TranscriptItem[],
	rows: readonly ActivityRow[],
	includeLast: boolean,
): (ActivityRow | WorkGroup)[] {
	const result: (ActivityRow | WorkGroup)[] = [];
	for (let start = 0; start < rows.length; ) {
		const prompt = items[rows[start].index];
		const user = prompt.kind === 'user' ? prompt : undefined;
		if (user) result.push(rows[start++]);
		let end = start;
		let afterWork = start;
		let lastAnswer = -1;
		let duration = user?.elapsedMs;
		let canFold = !!user;
		const parts: string[] = [];
		for (; end < rows.length; end++) {
			const item = items[rows[end].index];
			if (item.kind === 'user') break;
			if (item.kind === 'agent' || item.kind === 'turn-metadata') {
				duration = item.metadata?.durationMs ?? duration;
				if (item.metadata?.outcome && item.metadata.outcome !== 'completed')
					canFold = false;
				if (item.kind === 'agent' && /\S/.test(item.text)) {
					lastAnswer = end;
					parts.push(item.text);
				}
			} else if (
				item.kind === 'failure' ||
				item.kind === 'question-receipt' ||
				item.kind === 'notice' ||
				item.kind === 'session-message'
			) {
				canFold = false;
			} else {
				afterWork = end + 1;
				lastAnswer = -1;
				parts.length = 0;
			}
		}
		const complete =
			user?.turnStopReason !== undefined
				? user.turnStopReason === 'end_turn'
				: end < rows.length || includeLast;
		if (complete && canFold && afterWork > start && lastAnswer >= afterWork) {
			result.push({
				work: rows.slice(start, afterWork),
				index: rows[start].index,
				answer: rows[afterWork].index,
				label: workLabel(duration),
			});
			start = afterWork;
		}
		for (; start < end; start++) {
			const row = rows[start];
			result.push(
				complete && start === lastAnswer
					? {...row, answerText: parts.join('\n\n')}
					: row,
			);
		}
	}
	return result;
}
