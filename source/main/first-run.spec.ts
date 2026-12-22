import test from 'ava';
import type {DesktopSettings} from '@/shared/ipc';
import {E2E_ONBOARDED_SWITCH, skipFirstRunForTests} from './first-run';

function store(onboardingCompleted = false) {
	const patches: Array<Partial<DesktopSettings>> = [];
	return {
		patches,
		getSettings: () => ({onboardingCompleted}) as DesktopSettings,
		updateSettings: (patch: Partial<DesktopSettings>) => {
			patches.push(patch);
			return {onboardingCompleted: true} as DesktopSettings;
		},
	};
}

test('the development test switch marks the first run as done', t => {
	const fake = store();
	skipFirstRunForTests(fake, false, ['.', E2E_ONBOARDED_SWITCH]);
	t.deepEqual(fake.patches, [{onboardingCompleted: true}]);
});

test('a packaged app ignores the test switch', t => {
	const fake = store();
	skipFirstRunForTests(fake, true, [E2E_ONBOARDED_SWITCH]);
	t.deepEqual(fake.patches, []);
});
