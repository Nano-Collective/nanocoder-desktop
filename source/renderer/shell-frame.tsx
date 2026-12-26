import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {clampSize, ResizeHandle, usePanelSizes} from '@/renderer/resize-handle';

import {nextSidebarStep, sidebarLayout} from '@/renderer/sidebar-layout';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import {
	ariaKeyboardChord,
	formatKeyboardChord,
	matchesKeyboardChord,
	sidebarShortcut,
} from '@/shared/keyboard';

const paneGutter = 5;
const railMin = 260;
const chatMin = 420;
const workbenchMin = 440;
const workbenchDefaultMax = 720;
const narrowViewportMax = 840;
export const CompactRail = React.createContext(false);

const readViewport = () => ({
	width: globalThis.innerWidth ?? 1280,
	height: globalThis.innerHeight ?? 800,
});

function useViewport() {
	const [size, setSize] = React.useState(readViewport);
	React.useEffect(() => {
		const update = () => setSize(readViewport());
		globalThis.addEventListener('resize', update);
		return () => globalThis.removeEventListener('resize', update);
	}, []);
	return size;
}

export function workbenchSplitLayout({
	viewportWidth,
	railWidth,
	railHidden,
	paneGutter: gutter,
	savedWorkbench,
}: {
	viewportWidth: number;
	railWidth: number;
	railHidden: boolean;
	paneGutter: number;
	savedWorkbench?: number;
}) {
	const splitWidth = railHidden
		? viewportWidth
		: viewportWidth - gutter - railWidth;
	const workbenchDefault = Math.min(
		workbenchDefaultMax,
		Math.round(splitWidth * 0.45),
	);
	const workbenchMax = splitWidth - chatMin;
	const narrow =
		viewportWidth <= narrowViewportMax || workbenchMax < workbenchMin;
	const workbenchSize = clampSize(
		savedWorkbench ?? workbenchDefault,
		workbenchMin,
		workbenchMax,
	);
	return {
		splitWidth,
		workbenchMin,
		workbenchMax,
		workbenchSize,
		narrow,
	};
}

export function useShellLayout(settings = false, shortcut = true) {
	const [sizes, setSize] = usePanelSizes();
	const viewport = useViewport();
	const preferences = useSidebarPreferences();
	const [settingsHidden, setSettingsHidden] = React.useState(false);
	const [drawer, setDrawer] = React.useState(false);
	const small = !settings && viewport.width < 768;
	const mode = settings
		? settingsHidden
			? 'hidden'
			: 'expanded'
		: sidebarLayout(
				viewport.width,
				preferences.mode,
				drawer,
				preferences.step,
				preferences.useCompact,
			);
	const railHidden = mode === 'hidden';
	const next = nextSidebarStep(
		viewport.width,
		preferences.mode,
		preferences.step,
		preferences.useCompact,
	);
	const action = railHidden
		? 'show sidebar'
		: settings || small || next === 'hidden'
			? 'hide sidebar'
			: next === 'compact'
				? 'collapse sidebar'
				: 'expand sidebar';
	const restoreFocus = React.useRef(false);
	const toggleRef = React.useRef<HTMLButtonElement>(null);
	React.useLayoutEffect(() => {
		if (!restoreFocus.current) return;
		restoreFocus.current = false;
		toggleRef.current?.focus({preventScroll: true});
	});
	const toggle = React.useCallback(() => {
		// The button moves between the sidebar and window header.
		restoreFocus.current =
			!settings &&
			(small ||
				!!document.activeElement?.closest(
					'.shell-project-rail, .shell-rail-toggle',
				));
		if (settings) setSettingsHidden(v => !v);
		else if (small) setDrawer(v => !v);
		else preferences.setStep(next);
	}, [settings, small, preferences, next]);
	React.useEffect(() => {
		if (!small) setDrawer(false);
	}, [small]);
	React.useEffect(() => {
		if (settings || !shortcut) return;
		const mac = navigator.platform.startsWith('Mac');
		function key(event: KeyboardEvent) {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.keyCode === 229 ||
				document.querySelector('dialog:modal') ||
				!matchesKeyboardChord(sidebarShortcut(mac), event, mac)
			)
				return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest('.terminal-view,.cm-editor,[contenteditable=true]'))
				return;
			event.preventDefault();
			if (event.repeat) return;
			toggle();
		}
		window.addEventListener('keydown', key);
		return () => window.removeEventListener('keydown', key);
	}, [settings, toggle, shortcut]);
	// A saved size is kept between the limits the handles use, so a stored 1 cannot hide a panel.
	const canvasWidth = viewport.width - paneGutter;
	const railMax = Math.max(railMin, Math.min(420, canvasWidth - chatMin));
	const rail =
		mode === 'compact'
			? 74
			: mode === 'drawer'
				? 318
				: clampSize(
						sizes.rail ?? (viewport.width <= 1240 ? railMin : 318),
						railMin,
						railMax,
					);
	return {
		sizes,
		setSize,
		viewport,
		canvasWidth,
		railMax,
		rail,
		paneGutter,
		railHidden,
		opening:
			railHidden ||
			(!settings && !small && next !== 'hidden' && next !== 'compact'),
		action,
		mode,
		shortcut,
		settings,
		toggle,
		toggleRef,
		preferences,
	};
}

export function SidebarToggle({
	layout,
}: {
	layout: ReturnType<typeof useShellLayout>;
}) {
	const {railHidden, settings, toggle, toggleRef} = layout;
	const label = layout.action;
	const mac =
		typeof navigator !== 'undefined' && navigator.platform?.startsWith('Mac');
	return (
		<button
			type="button"
			className="shell-rail-toggle"
			ref={toggleRef}
			aria-label={label}
			title={
				settings || !layout.shortcut
					? label
					: label + ' (' + formatKeyboardChord(sidebarShortcut(mac), mac) + ')'
			}
			aria-expanded={!railHidden}
			aria-keyshortcuts={
				settings || !layout.shortcut
					? undefined
					: ariaKeyboardChord(sidebarShortcut(mac), mac)
			}
			onClick={toggle}
		>
			{settings ? (
				<Icon
					name={layout.opening ? 'sidebarOpen' : 'sidebarClose'}
					size={18}
				/>
			) : (
				<svg
					viewBox="0 0 34 20"
					width="34"
					height="20"
					fill="none"
					aria-hidden="true"
					data-opening={layout.opening}
				>
					<rect
						x="1"
						y="1"
						width="32"
						height="18"
						rx="5"
						stroke="currentColor"
						strokeOpacity=".54"
						strokeWidth="1.2"
					/>
					<rect
						className="fold-pane"
						x="3.5"
						y="3.5"
						width={railHidden ? 3 : layout.mode === 'compact' ? 6 : 9}
						height="13"
						rx="2.5"
						fill="currentColor"
						opacity=".85"
					/>
					<path
						d={
							layout.opening
								? 'm19 6.8 3.4 3.2-3.4 3.2'
								: 'm23 6.8-3.4 3.2 3.4 3.2'
						}
						stroke="currentColor"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="1.7"
					/>
				</svg>
			)}
		</button>
	);
}

function SidebarDrawer({
	shortcut,
	children,
	onDismiss,
}: {
	children: React.ReactNode;
	onDismiss: () => void;
	shortcut: boolean;
}) {
	const ref = React.useRef<HTMLDialogElement>(null);
	React.useLayoutEffect(() => {
		const el = ref.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	return (
		<dialog
			ref={ref}
			onKeyDown={event => {
				const mac = navigator.platform.startsWith('Mac');
				if (
					shortcut &&
					matchesKeyboardChord(sidebarShortcut(mac), event.nativeEvent, mac)
				) {
					event.preventDefault();
					if (!event.repeat) onDismiss();
				}
			}}
			aria-label="Workspace sidebar"
			className="sidebar-drawer"
			onCancel={event => {
				event.preventDefault();
				onDismiss();
			}}
			onClick={event => {
				if (event.target === event.currentTarget) onDismiss();
				else if (
					event.target instanceof Element &&
					event.target.closest(
						'.thread-open,.thread-new,.projects-open-folder,.sidebar-link,.footer-icon-button,.projects-add,.project-compose,.project-menu button,.sidebar-manage + .sidebar-popover button,.profile-popover button',
					)
				)
					onDismiss();
			}}
		>
			{children}
		</dialog>
	);
}

export function ShellFrame({
	layout,
	settings,
	title,
	logoSrc,
	sidebar,
	children,
	style,
	onFocusCapture,
}: {
	layout: ReturnType<typeof useShellLayout>;
	settings?: boolean;
	title: React.ReactNode;
	logoSrc?: string;
	sidebar: React.ReactNode;
	children: React.ReactNode;
	style?: React.CSSProperties;
	onFocusCapture?: React.FocusEventHandler<HTMLDivElement>;
}) {
	const {rail, railMax, railHidden, setSize} = layout;
	const logo = logoSrc && (
		<img className="official-logo" src={logoSrc} alt="" />
	);
	const railPanel = (
		<aside
			className="shell-project-rail"
			aria-label={settings ? 'settings navigation' : 'project rail'}
			data-focus-region={settings ? undefined : 'rail'}
		>
			{layout.mode === 'expanded' && (
				<ResizeHandle
					label="resize sidebar"
					axis="x"
					direction={1}
					className="shell-rail-resize"
					size={rail}
					min={railMin}
					max={railMax}
					onResize={size => setSize('rail', size)}
					onReset={() => setSize('rail', undefined)}
				/>
			)}
			<div className="shell-brand">
				{!railHidden && logo}
				<h1
					className={
						settings || !logoSrc ? 'shell-brand-title' : 'overlay-sr-only'
					}
				>
					{title}
				</h1>
				{!settings && !railHidden && <SidebarToggle layout={layout} />}
			</div>
			<CompactRail.Provider value={layout.mode === 'compact'}>
				{sidebar}
			</CompactRail.Provider>
		</aside>
	);
	return (
		<div
			data-sidebar={settings ? undefined : layout.mode}
			data-translucent={
				(!settings && layout.preferences.transparency > 0) || undefined
			}
			data-vibrancy={
				(!settings && navigator.platform?.startsWith('Mac')) || undefined
			}
			className={settings ? 'app-shell dialog-shell--settings' : 'app-shell'}
			data-rail-hidden={railHidden}
			style={
				{
					...style,
					'--shell-pane-gutter': `${paneGutter}px`,
					'--shell-rail-width': `${rail}px`,
					'--sidebar-transparency': `${layout.preferences.transparency}%`,
				} as React.CSSProperties
			}
			onFocusCapture={onFocusCapture}
		>
			{!settings && (
				<div className="workspace-window-controls">
					{railHidden && (
						<>
							{logo}
							<SidebarToggle layout={layout} />
						</>
					)}
				</div>
			)}
			{layout.mode === 'drawer' ? (
				<SidebarDrawer shortcut={layout.shortcut} onDismiss={layout.toggle}>
					{railPanel}
				</SidebarDrawer>
			) : (
				railPanel
			)}
			{children}
		</div>
	);
}
