import type {
	PermissionRequestInfo,
	ProjectEvent,
	StopReason,
	ThreadInfo,
} from '@/shared/ipc';

const stopped = {
	end_turn: 'Finished',
	cancelled: 'Cancelled',
	max_tokens: 'Token limit reached',
	max_turn_requests: 'Request limit reached',
	refusal: 'Refused',
} as const satisfies Record<StopReason, string>;

type Outcome = (typeof stopped)[StopReason] | 'Failed' | 'Interrupted';
const decisions = {
	tool: ['Tool approved', 'Tool denied'],
	question: ['Question answered', 'Question declined'],
	schedule: ['Schedule approved', 'Schedule declined'],
} as const;
type Decision = (typeof decisions)[keyof typeof decisions][number];

interface Activity {
	projectId: string;
	threadId: string;
	status: Outcome | `${Decision} · Resolved`;
}

export type HistoryItem = Activity & {time: number};

export function addActivity(
	list: HistoryItem[],
	entry: Activity,
	time: number,
) {
	return [{...entry, time}, ...list].slice(0, 50);
}

export function decisionActivity(
	thread: ThreadInfo,
	request: PermissionRequestInfo,
	optionId: string,
): Activity | undefined {
	const option = request.options.find(item => item.id === optionId);
	if (!option) return;
	const allow = option.kind === 'allow_once' || option.kind === 'allow_always';
	const kind = request.schedule
		? 'schedule'
		: request.question
			? 'question'
			: 'tool';
	const [approved, declined] = decisions[kind];
	return {
		projectId: thread.projectId,
		threadId: thread.id,
		status: `${allow ? approved : declined} · Resolved`,
	};
}

export function createTurnHistory() {
	const live = new Map<string, {projectId: string; outcome?: Outcome}>();
	return (event: ProjectEvent): Activity | undefined => {
		const {projectId} = event;
		if (event.type === 'project-removed') {
			for (const [id, run] of live)
				if (run.projectId === projectId) live.delete(id);
		}
		if (event.type === 'thread-removed') live.delete(event.threadId);
		if (event.type === 'turn' && event.result && !event.replay) {
			const run = live.get(event.threadId);
			if (run?.projectId === projectId)
				run.outcome = event.result.ok
					? stopped[event.result.value.stopReason]
					: 'Failed';
		}
		if (event.type !== 'thread') return;
		const {id, runState, archiveState} = event.thread;
		if (archiveState !== 'active') {
			live.delete(id);
			return;
		}
		if (runState === 'running' || runState === 'waiting-approval') {
			if (!live.has(id)) live.set(id, {projectId});
			return;
		}
		const run = live.get(id);
		if (!run || run.projectId !== projectId) return;
		live.delete(id);
		let status = run.outcome;
		if (runState === 'failed') status = 'Failed';
		else if (runState === 'interrupted')
			status = run.outcome === 'Cancelled' ? 'Cancelled' : 'Interrupted';
		else if (runState !== 'ready') return;
		if (status) return {projectId, threadId: id, status};
	};
}
