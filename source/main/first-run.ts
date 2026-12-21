import type {DesktopStore} from '@/main/store/contracts';

export const E2E_ONBOARDED_SWITCH = '--nanocoder-e2e-onboarded';

// Development-only, so routine end-to-end runs open on the workspace; a packaged app ignores it.
export function skipFirstRunForTests(
	store: Pick<DesktopStore, 'getSettings' | 'updateSettings'>,
	isPackaged: boolean,
	args: readonly string[],
): void {
	if (isPackaged || !args.includes(E2E_ONBOARDED_SWITCH)) return;
	if (!store.getSettings().onboardingCompleted)
		store.updateSettings({onboardingCompleted: true});
}
