import type {ActivityState} from '@/renderer/project-activity';
import type {ProjectInfo} from '@/shared/ipc';

export interface LocalTask {
	id: string;
	projectId: string;
	root: string;
	name?: string;
	text: string;
	due: number;
	interval: number;
	status: 'approved' | 'paused' | 'running' | 'failed' | 'completed';
	threadId?: string;
	previousThreadId?: string;
	detail?: string;
}

export interface PlanDraft {
	root: string;
	editing?: LocalTask;
	name: string;
	text: string;
	scheduled: boolean;
	start: string;
	interval: number;
}

export function linkedThreadId(task: LocalTask) {
	return task.threadId ?? task.previousThreadId;
}

export function projectTasks(
	tasks: LocalTask[],
	project: Pick<ProjectInfo, 'id' | 'canonicalRoot'>,
	threadId?: string,
) {
	return tasks.filter(
		task =>
			task.projectId === project.id &&
			task.root === project.canonicalRoot &&
			(threadId === undefined || linkedThreadId(task) === threadId),
	);
}

export function reviseTask(
	tasks: LocalTask[],
	original: LocalTask,
	replacement: LocalTask | null,
) {
	if (original.status === 'running' || !tasks.includes(original)) return tasks;
	return replacement
		? tasks.map(task => (task === original ? replacement : task))
		: tasks.filter(task => task !== original);
}

export function claimDue(
	tasks: LocalTask[],
	projects: Pick<
		ProjectInfo,
		'id' | 'canonicalRoot' | 'availability' | 'trusted'
	>[],
	activity: ActivityState,
	now: number,
) {
	const busy = new Set(
		tasks.filter(task => task.status === 'running').map(task => task.projectId),
	);
	let changed = false;
	const next = tasks.map((task): LocalTask => {
		if (task.status !== 'approved') return task;
		const project = projects.find(p => p.id === task.projectId);
		if (
			!project?.trusted ||
			project.canonicalRoot !== task.root ||
			project.availability !== 'available'
		) {
			changed = true;
			return {
				...task,
				status: 'paused',
				detail: 'Project unavailable. Review and approve again.',
			};
		}
		const status = activity[task.projectId]?.status;
		if (
			task.due > now ||
			busy.has(task.projectId) ||
			status === 'running' ||
			status === 'needs-approval'
		)
			return task;
		busy.add(task.projectId);
		changed = true;
		return {
			...task,
			status: 'running',
			previousThreadId: task.threadId,
			threadId: undefined,
			detail: undefined,
		};
	});
	return changed ? next : tasks;
}

export function settleTask(
	task: LocalTask,
	success: boolean,
	now: number,
): LocalTask {
	return {
		...task,
		threadId: linkedThreadId(task),
		previousThreadId: undefined,
		status: !success ? 'failed' : task.interval ? 'approved' : 'completed',
		due: success && task.interval ? now + task.interval : task.due,
	};
}
