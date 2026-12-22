import test from 'ava';
import {ProjectActivityTracker} from '@/main/threads/project-activity';
import type {
	ProjectActivityStatus,
	ProjectEvent,
	ThreadInfo,
	ThreadRunState,
} from '@/shared/ipc';

function fixture(active: string | undefined = 'a', focused = true) {
	const published: Array<[string, ProjectActivityStatus]> = [];
	let current: string | undefined = active;
	let windowFocused = focused;
	const tracker = new ProjectActivityTracker({
		active: () => current,
		windowFocused: () => windowFocused,
		publish: (projectId, status) => published.push([projectId, status]),
	});
	let sequence = 0;
	const thread = (
		projectId: string,
		id: string,
		runState: ThreadRunState,
	): ProjectEvent => {
		sequence += 1;
		return {
			type: 'thread',
			projectId,
			sequence,
			thread: {id, projectId, runState} as ThreadInfo,
		};
	};
	return {
		tracker,
		published,
		thread,
		setActive: (projectId: string | undefined) => {
			current = projectId;
		},
		setFocused: (next: boolean) => {
			windowFocused = next;
		},
	};
}

test('CHAT-22 a turn that finishes in the background leaves a finished marker until the project is opened', t => {
	const f = fixture();
	f.tracker.observe(f.thread('b', '1', 'running'));
	f.tracker.observe(f.thread('b', '1', 'ready'));
	t.deepEqual(f.published.at(-1), ['b', 'finished']);
	f.tracker.activate('b');
	t.deepEqual(f.published.at(-1), ['b', 'idle']);
});
