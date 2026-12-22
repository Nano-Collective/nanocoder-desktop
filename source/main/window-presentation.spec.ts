import test from 'ava';
import {
	createWindowRecovery,
	E2E_HIDDEN_SWITCH,
	hiddenTestWindows,
	initialWindowSize,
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
