import type {DefaultMode, DesktopSettings} from '@/shared/ipc';

export const ONBOARDING_STEPS = ['welcome', 'preferences', 'profile'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export const ONBOARDING_MODES: readonly DefaultMode[] = [
	'normal',
	'plan',
	'architect',
	'auto-accept',
];

/** First run is a profile that never finished or skipped onboarding and has no project. */
export function needsOnboarding(
	settings: Pick<DesktopSettings, 'onboardingCompleted'>,
	projectCount: number,
): boolean {
	return !settings.onboardingCompleted && projectCount === 0;
}

export function stepNumber(step: OnboardingStep): number {
	return ONBOARDING_STEPS.indexOf(step) + 1;
}

export function nextStep(step: OnboardingStep): OnboardingStep | null {
	return ONBOARDING_STEPS[stepNumber(step)] ?? null;
}

export function previousStep(step: OnboardingStep): OnboardingStep | null {
	const index = stepNumber(step) - 2;
	return index < 0 ? null : ONBOARDING_STEPS[index];
}

export interface EnterKey {
	key: string;
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	repeat?: boolean;
	isComposing?: boolean;
	defaultPrevented: boolean;
}

export interface EnterTarget {
	tagName: string;
	role: string | null;
	isContentEditable?: boolean;
}

const INTERACTIVE_TAGS = new Set([
	'A',
	'BUTTON',
	'INPUT',
	'SELECT',
	'TEXTAREA',
	'SUMMARY',
]);
const INTERACTIVE_ROLES = new Set([
	'button',
	'combobox',
	'listbox',
	'option',
	'radio',
	'textbox',
	'link',
]);

/** Whether a bare Enter should take the step's main action: never on a control that handles Enter itself. */
export function advancesOnEnter(
	event: EnterKey,
	target: EnterTarget | null,
): boolean {
	// A held Enter would otherwise run through every step as each heading takes focus.
	if (
		event.key !== 'Enter' ||
		event.repeat ||
		event.defaultPrevented ||
		event.isComposing
	)
		return false;
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
		return false;
	if (!target) return true;
	if (target.isContentEditable) return false;
	if (INTERACTIVE_TAGS.has(target.tagName.toUpperCase())) return false;
	return !(target.role && INTERACTIVE_ROLES.has(target.role));
}

/** The radio a key moves to in a row of choices, wrapping at both ends; null for any other key. */
export function radioStep(
	key: string,
	current: number,
	count: number,
): number | null {
	switch (key) {
		case 'ArrowDown':
		case 'ArrowRight':
			return (current + 1) % count;
		case 'ArrowUp':
		case 'ArrowLeft':
			return (current - 1 + count) % count;
		case 'Home':
			return 0;
		case 'End':
			return count - 1;
		default:
			return null;
	}
}
