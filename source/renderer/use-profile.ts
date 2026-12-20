import {useEffect, useSyncExternalStore} from 'react';
import {
	ProfileController,
	type ProfileState,
} from '@/renderer/profile-controller';

const offline: ProfileState = {
	profile: null,
	loaded: false,
	saving: false,
	choosing: false,
	error: null,
	draftName: null,
	nameProblem: null,
};

let shared: ProfileController | undefined;

// One controller for the window, so every view of the profile stays in step.
function profileController(): ProfileController {
	shared ??= new ProfileController(window.desktop.profile);
	return shared;
}

export function useProfile(): {
	state: ProfileState;
	controller?: ProfileController;
} {
	const controller =
		typeof window === 'undefined' ? undefined : profileController();
	const state = useSyncExternalStore(
		controller?.subscribe ?? noSubscription,
		controller?.snapshot ?? offlineState,
		offlineState,
	);
	useEffect(() => {
		void controller?.load();
	}, [controller]);
	return {state, controller};
}

const noSubscription = () => () => {};
const offlineState = () => offline;
