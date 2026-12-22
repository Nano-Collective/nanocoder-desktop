import test from 'ava';
import {
	createWindowRecovery,
	E2E_HIDDEN_SWITCH,
	hiddenTestWindows,
} from './window-presentation';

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
