import type {DefaultMode, ThreadInfo} from '@/shared/ipc';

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
