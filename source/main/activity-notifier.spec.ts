import test from 'ava';
import {createActivityNotifier} from '@/main/activity-notifier';
import type {ProjectActivityStatus} from '@/shared/ipc';

function fixture(
	options: {supported?: boolean; focused?: boolean; closed?: boolean} = {},
) {
	const shown: Array<{title: string; body: string}> = [];
	const opened: string[] = [];
	const restored: string[] = [];
	let click: (() => void) | undefined;
	const notify = createActivityNotifier({
		supported: () => options.supported ?? true,
		windowFocused: () => options.focused ?? false,
		projectName: id => (id === 'a' ? 'web' : id === 'b' ? 'api' : undefined),
		show: (notification, onClick) => {
			shown.push(notification);
			click = onClick;
		},
		open: id => opened.push(id),
		windowReady: () => !options.closed,
		reopen: id => restored.push(id),
	});
	const change = (
		status: ProjectActivityStatus,
		projectId = 'b',
		previous: ProjectActivityStatus = 'running',
	) => notify({projectId, previous, status});
	return {shown, opened, restored, change, click: () => click?.()};
}

test('CHAT-22 an unfocused window notifies for approval, completion and failure in both active and background projects', t => {
	const f = fixture();
	f.change('needs-approval', 'a');
	f.change('finished', 'a');
	f.change('failed', 'a');
	f.change('needs-approval', 'b');
	f.change('finished', 'b');
	f.change('failed', 'b');
	t.deepEqual(
		f.shown.map(item => item.body),
		[
			'web is waiting for your approval',
			'web has finished',
			'web stopped with an error',
			'api is waiting for your approval',
			'api has finished',
			'api stopped with an error',
		],
	);
	t.true(f.shown.every(item => item.title === 'Nanocoder'));
});

test('CHAT-22 the text carries only the project name, never a command, file or message', t => {
	const f = fixture();
	f.change('needs-approval');
	t.regex(f.shown[0].body, /^api is waiting for your approval$/);
	const nameless = fixture();
	nameless.change('finished', 'unknown');
	t.is(nameless.shown[0].body, 'A project has finished');
});
