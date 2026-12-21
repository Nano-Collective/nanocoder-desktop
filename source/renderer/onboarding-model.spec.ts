import test from 'ava';
import {
	advancesOnEnter,
	type EnterKey,
	needsOnboarding,
	nextStep,
	ONBOARDING_MODES,
	previousStep,
	radioStep,
	stepNumber,
} from '@/renderer/onboarding-model';

const enter: EnterKey = {
	key: 'Enter',
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
	defaultPrevented: false,
};

test('a new profile with no project needs onboarding', t => {
	t.true(needsOnboarding({onboardingCompleted: false}, 0));
});

test('a completed or skipped onboarding never shows again', t => {
	t.false(needsOnboarding({onboardingCompleted: true}, 0));
});

test('a profile with a project skips onboarding even without the flag', t => {
	t.false(needsOnboarding({onboardingCompleted: false}, 1));
});

test('steps run welcome, preferences, profile and number from one', t => {
	t.is(stepNumber('welcome'), 1);
	t.is(stepNumber('profile'), 3);
	t.is(nextStep('welcome'), 'preferences');
	t.is(nextStep('preferences'), 'profile');
	t.is(nextStep('profile'), null);
	t.is(previousStep('welcome'), null);
	t.is(previousStep('profile'), 'preferences');
});

test('default mode choices never include yolo', t => {
	t.deepEqual(ONBOARDING_MODES, ['normal', 'plan', 'architect', 'auto-accept']);
	t.false((ONBOARDING_MODES as readonly string[]).includes('yolo'));
});

test('a bare Enter on the page advances', t => {
	t.true(advancesOnEnter(enter, null));
	t.true(advancesOnEnter(enter, {tagName: 'H1', role: null}));
	t.true(advancesOnEnter(enter, {tagName: 'body', role: null}));
});

test('Enter on a control keeps its own meaning', t => {
	for (const tagName of ['BUTTON', 'INPUT', 'TEXTAREA', 'A', 'select'])
		t.false(advancesOnEnter(enter, {tagName, role: null}), tagName);
	for (const role of ['radio', 'combobox', 'option', 'button'])
		t.false(advancesOnEnter(enter, {tagName: 'DIV', role}), role);
	t.false(
		advancesOnEnter(enter, {
			tagName: 'DIV',
			role: null,
			isContentEditable: true,
		}),
	);
});

test('modified, held, composing, handled or other keys do not advance', t => {
	t.false(advancesOnEnter({...enter, key: 'a'}, null));
	t.false(advancesOnEnter({...enter, repeat: true}, null));
	t.false(advancesOnEnter({...enter, shiftKey: true}, null));
	t.false(advancesOnEnter({...enter, metaKey: true}, null));
	t.false(advancesOnEnter({...enter, ctrlKey: true}, null));
	t.false(advancesOnEnter({...enter, altKey: true}, null));
	t.false(advancesOnEnter({...enter, isComposing: true}, null));
	t.false(advancesOnEnter({...enter, defaultPrevented: true}, null));
});

test('arrow keys move through a row of choices and wrap', t => {
	t.is(radioStep('ArrowRight', 0, 3), 1);
	t.is(radioStep('ArrowDown', 2, 3), 0);
	t.is(radioStep('ArrowLeft', 0, 3), 2);
	t.is(radioStep('ArrowUp', 2, 3), 1);
	t.is(radioStep('Home', 2, 3), 0);
	t.is(radioStep('End', 0, 3), 2);
	t.is(radioStep('Enter', 0, 3), null);
});
