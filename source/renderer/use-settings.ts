import {useCallback, useEffect, useState, useSyncExternalStore} from 'react';
import {SettingsController} from '@/renderer/settings-controller';
import type {SettingsPatch} from '@/shared/ipc';

export function useSettings() {
	const [controller] = useState(() => new SettingsController(window.desktop));
	const subscribe = useCallback(
		(listener: () => void) => controller.subscribe(listener),
		[controller],
	);
	const state = useSyncExternalStore(subscribe, () => controller.snapshot());
	useEffect(() => {
		void controller.load();
		return () => controller.dispose();
	}, [controller]);
	return {
		settings: state.settings,
		loaded: state.loaded,
		saving: state.saving,
		error: state.error,
		current: useCallback(() => controller.snapshot().settings, [controller]),
		update: useCallback(
			(patch: SettingsPatch) => controller.update(patch),
			[controller],
		),
	};
}
