import type {DefaultMode, ThreadInfo} from '@/shared/ipc';

interface ThreadGroup {
	id: 'today' | 'earlier' | 'archived';
	threads: ThreadInfo[];
}

export function threadGroups(
	projectId: string | null,
	threads: readonly ThreadInfo[],
	now: Date,
): ThreadGroup[] {
	if (!projectId) return [];
	const sorted = threads
		.filter(
			thread =>
				thread.projectId === projectId &&
				!(thread.runState === 'new' && thread.title === 'new thread'),
		)
		.sort(
			(a, b) =>
				Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt) ||
				a.id.localeCompare(b.id),
		);
	const today = (thread: ThreadInfo) =>
		new Date(thread.lastActivityAt).toDateString() === now.toDateString();
	const active = sorted.filter(thread => thread.archiveState === 'active');
	return [
		{id: 'today', threads: active.filter(today)},
		{id: 'earlier', threads: active.filter(thread => !today(thread))},
		{
			id: 'archived',
			threads: sorted.filter(thread => thread.archiveState === 'archived'),
		},
	];
}

export function untouchedThread(
	thread: ThreadInfo,
	defaultMode: DefaultMode = 'normal',
	attachmentCount = 0,
): boolean {
	return (
		attachmentCount === 0 &&
		thread.runState === 'new' &&
		thread.mode === defaultMode &&
		thread.archiveState === 'active' &&
		thread.nanocoderSessionId === null &&
		thread.title === 'new thread'
	);
}

export function compactAge(iso: string, now: Date): string {
	const then = Date.parse(iso);
	if (Number.isNaN(then)) return '';
	const minutes = Math.floor(Math.max(0, now.getTime() - then) / 60000);
	if (minutes < 1) return 'now';
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

export function threadStateLabel(state: ThreadInfo['runState']): string {
	return state === 'waiting-approval' ? 'approval required' : state;
}

export function threadMutationReason(
	thread: ThreadInfo | null,
	pending: boolean,
): string | undefined {
	if (pending) return 'another thread request is pending';
	if (!thread) return 'select a thread in this project';
	if (thread.runState === 'running' || thread.runState === 'waiting-approval')
		return 'wait for this thread to finish';
	return undefined;
}
