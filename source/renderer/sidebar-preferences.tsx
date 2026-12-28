import * as React from 'react';
import {
	defaultSidebarTransparency,
	parseSidebarMode,
	parseSidebarTransparency,
	type SidebarMode,
	type SidebarStep,
} from '@/renderer/sidebar-layout';

function read(key: string) {
	try {
		return globalThis.localStorage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}
function save(key: string, value: string) {
	try {
		globalThis.localStorage?.setItem(key, value);
	} catch {
		/* The current window keeps the preference. */
	}
}

const modeKey = 'workspace.sidebar.mode';
const stepKey = 'workspace.sidebar.step';
const compactKey = 'workspace.sidebar.useCompact';
const navigationKey = 'workspace.sidebar.navigation';
type CompactNavigation = 'icons' | 'picker';
const transparencyKey = 'workspace.sidebar.transparency';
const viewKey = 'workspace.sidebar.view';
const workingKey = 'workspace.sidebar.working';
type SidebarView = 'Projects' | 'Threads';
const preferences = React.createContext({
	view: 'Projects' as SidebarView,
	working: true,
	setView: (_value: SidebarView) => {},
	setWorking: (_value: boolean) => {},
	mode: 'auto' as SidebarMode,
	step: 'default' as SidebarStep,
	useCompact: true,
	navigation: 'icons' as CompactNavigation,
	setNavigation: (_value: CompactNavigation) => {},
	transparency: defaultSidebarTransparency,
	setTransparency: (_value: number) => {},
	setMode: (_mode: SidebarMode) => {},
	setStep: (_step: SidebarStep) => {},
	setUseCompact: (_useCompact: boolean) => {},
});

export function SidebarProvider({children}: {children: React.ReactNode}) {
	const [navigation, changeNavigation] = React.useState<CompactNavigation>(
		() => (read(navigationKey) === 'picker' ? 'picker' : 'icons'),
	);
	const [view, changeView] = React.useState<SidebarView>(() =>
		read(viewKey) === 'Threads' ? 'Threads' : 'Projects',
	);
	const [working, changeWorking] = React.useState(
		() => read(workingKey) !== 'false',
	);
	const [mode, changeMode] = React.useState(() =>
		parseSidebarMode(read(modeKey)),
	);
	const [useCompact, changeUseCompact] = React.useState(
		() => read(compactKey) !== 'false',
	);
	const [step, changeStep] = React.useState<SidebarStep>(() => {
		const saved = read(stepKey);
		if (
			saved === 'hidden' ||
			saved === 'compact' ||
			saved === 'returning' ||
			saved === 'expanded'
		)
			return saved;
		if (
			saved === null &&
			(read('workspace.sidebar.hidden') === 'true' ||
				read(modeKey) === 'hidden')
		)
			return 'hidden';
		return 'default';
	});
	const setStep = React.useCallback((next: SidebarStep) => {
		changeStep(next);
		save(stepKey, next);
	}, []);
	const [transparency, changeTransparency] = React.useState(() =>
		parseSidebarTransparency(
			read(transparencyKey) ??
				(read('workspace.sidebar.translucent') === 'false' ? '0' : null),
		),
	);
	const value = React.useMemo(
		() => ({
			view,
			working,
			setView(next: SidebarView) {
				changeView(next);
				save(viewKey, next);
			},
			setWorking(next: boolean) {
				changeWorking(next);
				save(workingKey, String(next));
			},
			mode,
			step,
			setStep,
			useCompact,
			navigation,
			setNavigation(next: CompactNavigation) {
				changeNavigation(next);
				save(navigationKey, next);
			},
			transparency,
			setTransparency(next: number) {
				changeTransparency(next);
				save(transparencyKey, String(next));
			},
			setMode(next: SidebarMode) {
				changeMode(next);
				save(modeKey, next);
				setStep('default');
			},
			setUseCompact(next: boolean) {
				changeUseCompact(next);
				save(compactKey, String(next));
				if (step !== 'hidden') setStep('default');
			},
		}),
		[mode, step, setStep, useCompact, transparency, view, working, navigation],
	);
	return <preferences.Provider value={value}>{children}</preferences.Provider>;
}
export function useSidebarPreferences() {
	return React.useContext(preferences);
}
