import test from 'ava';
import {
	createWindowRecovery,
	E2E_HIDDEN_SWITCH,
	hiddenTestWindows,
	initialWindowSize,
	presentWindow,
	windowControls,
} from './window-presentation';

test('the workspace fits the available desktop and respects the minimum width', t => {
	t.deepEqual(initialWindowSize({width: 1920, height: 1050}), {
		width: 1400,
		height: 916,
	});
	t.deepEqual(initialWindowSize({width: 1280, height: 760}), {
		width: 1248,
		height: 728,
	});
	t.is(initialWindowSize({width: 650, height: 600}).width, 640);
});

test('native title buttons stay visible over both workspace themes', t => {
	for (const platform of ['win32', 'linux'] as const) {
		const light = windowControls(platform, 'light', true);
		const dark = windowControls(platform, 'dark', false);
		t.is(light.titleBarStyle, 'hidden');
		t.is(dark.titleBarStyle, 'hidden');
		t.notDeepEqual(light.titleBarOverlay, dark.titleBarOverlay);
		t.deepEqual(windowControls(platform, 'system', false), light);
		t.deepEqual(windowControls(platform, 'system', true), dark);
	}
	t.like(windowControls('darwin', 'dark', true), {
		vibrancy: 'sidebar',
		backgroundColor: '#00000000',
	});
	t.is(windowControls('darwin', 'dark', true).titleBarStyle, 'hiddenInset');
});

test('quiet windows require the exact explicit development-only switch', t => {
	t.true(hiddenTestWindows(false, [E2E_HIDDEN_SWITCH]));
	t.false(hiddenTestWindows(false, []));
	t.false(hiddenTestWindows(false, [`${E2E_HIDDEN_SWITCH}=true`]));
});

test('packaged launches ignore the hidden test switch', t => {
	t.false(hiddenTestWindows(true, [E2E_HIDDEN_SWITCH]));
});

test('quiet activation never restores, shows or focuses a native window', t => {
	const calls: string[] = [];
	presentWindow(
		{
			isMinimized: () => {
				calls.push('isMinimized');
				return true;
			},
			restore: () => calls.push('restore'),
			show: () => calls.push('show'),
			focus: () => calls.push('focus'),
		},
		true,
	);
	t.deepEqual(calls, []);
});

test('normal and packaged presentation retains native restore, show and focus', t => {
	for (const minimized of [false, true]) {
		const calls: string[] = [];
		presentWindow(
			{
				isMinimized: () => minimized,
				restore: () => calls.push('restore'),
				show: () => calls.push('show'),
				focus: () => calls.push('focus'),
			},
			hiddenTestWindows(true, [E2E_HIDDEN_SWITCH]),
		);
		t.deepEqual(
			calls,
			minimized ? ['restore', 'show', 'focus'] : ['show', 'focus'],
		);
	}
});

function recoveryFixture(
	overrides: Partial<Parameters<typeof createWindowRecovery>[0]> = {},
) {
	const calls: string[] = [];
	const recovery = createWindowRecovery({
		load: async () => {
			calls.push('load');
		},
		stopped: () => false,
		smokeTest: false,
		hidden: false,
		askRetry: async () => {
			calls.push('ask');
			return false;
		},
		quit: () => calls.push('quit'),
		...overrides,
	});
	return {calls, recovery};
}

test('a failed first navigation gets one automatic reload before asking to quit', async t => {
	let attempts = 0;
	const {calls, recovery} = recoveryFixture({
		load: async () => {
			attempts++;
			throw new Error('unavailable');
		},
	});
	await recovery.load();
	t.is(attempts, 2);
	t.deepEqual(calls, ['ask', 'quit']);
});

test('renderer crashes do not loop across successful loads and a manual retry still works', async t => {
	let prompts = 0;
	const {calls, recovery} = recoveryFixture({
		askRetry: async () => ++prompts === 1,
	});
	await recovery.load();
	await recovery.rendererGone();
	t.deepEqual(calls, ['load', 'load']);
	await recovery.rendererGone();
	await recovery.rendererGone();
	t.deepEqual(calls, ['load', 'load', 'load', 'quit']);
	t.is(prompts, 2);
});

test('renderer loss while navigating makes its late load failure stale', async t => {
	let reject!: () => void;
	const first = new Promise<void>((_resolve, fail) => {
		reject = () => fail(new Error('superseded'));
	});
	let attempts = 0;
	const {calls, recovery} = recoveryFixture({
		load: async () => {
			if (++attempts === 1) await first;
		},
	});
	const opening = recovery.load();
	await recovery.rendererGone();
	reject();
	await opening;
	t.is(attempts, 2);
	t.deepEqual(calls, []);
});

test('a closed window cannot be reopened by late recovery callbacks', async t => {
	let closed = false;
	let prompts = 0;
	const {calls, recovery} = recoveryFixture({
		stopped: () => closed,
		askRetry: async () => {
			prompts++;
			closed = true;
			return true;
		},
	});
	await recovery.rendererGone();
	await recovery.rendererGone();
	await recovery.rendererGone();
	t.is(prompts, 1);
	t.deepEqual(calls, ['load']);
});

test('smoke and hidden recovery are non-interactive', async t => {
	for (const smokeTest of [false, true]) {
		const {calls, recovery} = recoveryFixture({hidden: !smokeTest, smokeTest});
		await recovery.rendererGone();
		if (!smokeTest) await recovery.rendererGone();
		t.deepEqual(calls, smokeTest ? ['quit'] : ['load', 'quit']);
	}
});

test('a navigation superseded by reload never starts an extra recovery load', async t => {
	for (const reason of [{code: 'ERR_ABORTED'}, {errno: -3}]) {
		let attempts = 0;
		const {calls, recovery} = recoveryFixture({
			load: async () => {
				attempts++;
				throw Object.assign(new Error('superseded'), reason);
			},
		});
		await recovery.load();
		t.is(attempts, 1);
		t.deepEqual(calls, []);
	}
});

test('a cancelled smoke test navigation still reports failure', async t => {
	const {calls, recovery} = recoveryFixture({
		smokeTest: true,
		load: async () => {
			throw Object.assign(new Error('aborted'), {errno: -3});
		},
	});
	await recovery.load();
	t.deepEqual(calls, ['quit']);
});
