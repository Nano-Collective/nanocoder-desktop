export type SidebarMode = 'auto' | 'compact' | 'expanded';
export const defaultSidebarTransparency = 12;

export function parseSidebarTransparency(value: string | null): number {
	return value !== null && /^(?:[1-9]?\d|100)$/.test(value)
		? Number(value)
		: defaultSidebarTransparency;
}

export function parseSidebarMode(value: string | null): SidebarMode {
	return value === 'compact' || value === 'expanded' ? value : 'auto';
}

// Compact appears twice in the cycle, with different destinations.
export type SidebarStep =
	| 'default'
	| 'compact'
	| 'hidden'
	| 'returning'
	| 'expanded';

export function sidebarLayout(
	width: number,
	mode: SidebarMode,
	drawerOpen: boolean,
	step: SidebarStep = 'default',
	useCompact = true,
) {
	if (width < 768) return drawerOpen ? 'drawer' : 'hidden';
	if (step === 'hidden') return 'hidden';
	if (!useCompact || step === 'expanded') return 'expanded';
	if (step !== 'default') return 'compact';
	return mode === 'auto' ? (width < 1024 ? 'compact' : 'expanded') : mode;
}

export function nextSidebarStep(
	width: number,
	mode: SidebarMode,
	step: SidebarStep,
	useCompact: boolean,
): SidebarStep {
	if (step === 'hidden') return useCompact ? 'returning' : 'default';
	if (!useCompact) return 'hidden';
	if (step === 'returning')
		return sidebarLayout(width, mode, false) === 'expanded'
			? 'default'
			: 'expanded';
	return sidebarLayout(width, mode, false, step) === 'expanded'
		? 'compact'
		: 'hidden';
}
