import {E2E_ONBOARDED_SWITCH} from '@/main/first-run';
import {E2E_HIDDEN_SWITCH} from '@/main/window-presentation';

// The suite compares computed styles with whole CSS pixels, which only hold at a display scale of 1.
export const FIXED_SCALE_SWITCH = '--force-device-scale-factor=1';

// Routine launches skip the first-run steps; a launch for those steps passes firstRun.
export function e2eArguments(
	args: readonly string[],
	visible = process.env.NANOCODER_E2E_VISIBLE,
	firstRun = false,
): string[] {
	const normal = args.filter(
		arg =>
			arg !== E2E_HIDDEN_SWITCH &&
			arg !== FIXED_SCALE_SWITCH &&
			arg !== E2E_ONBOARDED_SWITCH,
	);
	const started = firstRun ? normal : [...normal, E2E_ONBOARDED_SWITCH];
	return visible === '1'
		? started
		: [...started, FIXED_SCALE_SWITCH, E2E_HIDDEN_SWITCH];
}
