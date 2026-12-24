export type ToolTab = 'files' | 'review' | 'browser' | 'terminal';
export type BrowserTabId = 'browser' | `browser:${number}`;
export function isBrowserTab(tab: WorkbenchTab | null): tab is BrowserTabId {
	return tab === 'browser' || !!tab?.startsWith('browser:');
}
export function nextBrowserTab(tabs: readonly WorkbenchTab[]): BrowserTabId {
	let id: BrowserTabId = 'browser';
	for (let n = 2; tabs.includes(id) && n <= tabLimit; n++) id = `browser:${n}`;
	return id;
}
export type WorkbenchTab =
	| BrowserTabId
	| ToolTab
	| 'new'
	| 'subagents'
	| `chat:${number}`
	| `file:${string}`;
export function standaloneTab(tab: WorkbenchTab | null) {
	return tab === 'new' || tab === 'subagents' || !!tab?.startsWith('chat:');
}
export interface TabState {
	tabs: WorkbenchTab[];
	active: WorkbenchTab | null;
}
export const tabLimit = 8;
export function isTool(tab: WorkbenchTab): tab is ToolTab {
	return (
		tab === 'files' ||
		tab === 'review' ||
		tab === 'browser' ||
		tab === 'terminal'
	);
}
export function openTab(state: TabState, tab: WorkbenchTab | null): TabState {
	if (tab === state.active) return state;
	if (!tab) return {...state, active: null};
	const tabs: WorkbenchTab[] = state.tabs.filter(id => id !== 'new');
	if (!tabs.includes(tab)) {
		if (tabs.length >= tabLimit) return state;
		tabs.push(tab);
	}
	return {tabs, active: tab};
}
export function closeTab(state: TabState, tab: WorkbenchTab): TabState {
	const index = state.tabs.indexOf(tab);
	if (index < 0) return state;
	const tabs = state.tabs.filter(id => id !== tab);
	const active =
		state.active === tab ? (tabs[index] ?? tabs.at(-1) ?? null) : state.active;
	return {tabs, active};
}
export const projectTabMemoryLimit = 64;
export type ProjectTabMemory = ReadonlyMap<string, TabState>;

function builtInTabState(state: TabState): TabState {
	const tabs: WorkbenchTab[] = [];
	for (const tab of state.tabs) {
		if (isTool(tab) && !tabs.includes(tab)) tabs.push(tab);
	}
	const active = state.active && isTool(state.active) ? state.active : null;
	if (active && !tabs.includes(active)) tabs.push(active);
	return {tabs, active};
}

export function switchProjectTabs(
	remembered: ProjectTabMemory,
	fromProjectId: string | null,
	toProjectId: string | null,
	current: TabState,
): {state: TabState; remembered: Map<string, TabState>} {
	const nextMemory = new Map(remembered);
	if (fromProjectId === toProjectId)
		return {state: current, remembered: nextMemory};
	if (fromProjectId !== null) {
		nextMemory.delete(fromProjectId);
		nextMemory.set(fromProjectId, builtInTabState(current));
		while (nextMemory.size > projectTabMemoryLimit) {
			const oldest = nextMemory.keys().next().value;
			if (oldest === undefined) break;
			nextMemory.delete(oldest);
		}
	}
	if (toProjectId === null) {
		return {state: {tabs: [], active: null}, remembered: nextMemory};
	}
	const restored = nextMemory.get(toProjectId);
	if (restored) {
		nextMemory.delete(toProjectId);
		nextMemory.set(toProjectId, restored);
		return {
			state: {tabs: [...restored.tabs], active: restored.active},
			remembered: nextMemory,
		};
	}
	const active =
		current.active && isTool(current.active) ? current.active : null;
	return {
		state: {tabs: active ? [active] : [], active},
		remembered: nextMemory,
	};
}
