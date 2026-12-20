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

test('the first run is left alone without the exact switch or once it is done', t => {
	for (const args of [['.'], ['.', `${E2E_ONBOARDED_SWITCH}=true`]]) {
		const fake = store();
		skipFirstRunForTests(fake, false, args);
		t.deepEqual(fake.patches, []);
	}
	const done = store(true);
	skipFirstRunForTests(done, false, [E2E_ONBOARDED_SWITCH]);
	t.deepEqual(done.patches, []);
});

test('a packaged app ignores the test switch', t => {
	const fake = store();
	skipFirstRunForTests(fake, true, [E2E_ONBOARDED_SWITCH]);
	t.deepEqual(fake.patches, []);
});
