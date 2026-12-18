import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {clampSize, ResizeHandle, usePanelSizes} from '@/renderer/resize-handle';

const paneGutter = 5;
const railMin = 260;
const chatMin = 420;
const workbenchMin = 440;
const workbenchDefaultMax = 720;
const narrowViewportMax = 840;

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

export function useShellLayout() {
	const [sizes, setSize] = usePanelSizes();
	const viewport = useViewport();
	const [railHidden, setRailHidden] = React.useState(false);
	// A saved size is kept between the limits the handles use, so a stored 1 cannot hide a panel.
	const canvasWidth = viewport.width - paneGutter;
	const railMax = Math.max(railMin, Math.min(420, canvasWidth - chatMin));
	const rail = clampSize(sizes.rail ?? railMin, railMin, railMax);
	return {
		sizes,
		setSize,
		viewport,
		canvasWidth,
		railMax,
		rail,
		paneGutter,
		railHidden,
		setRailHidden,
	};
}

export function SidebarToggle({
	layout,
}: {
	layout: Pick<
		ReturnType<typeof useShellLayout>,
		'railHidden' | 'setRailHidden'
	>;
}) {
	const {railHidden, setRailHidden} = layout;
	const label = railHidden ? 'show sidebar' : 'hide sidebar';
	return (
		<button
			type="button"
			className="shell-rail-toggle"
			aria-label={label}
			title={label}
			aria-expanded={!railHidden}
			onClick={() => setRailHidden(hidden => !hidden)}
		>
			<Icon name="sidebar" />
		</button>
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
	return (
		<div
			className={settings ? 'app-shell dialog-shell--settings' : 'app-shell'}
			data-rail-hidden={railHidden}
			style={
				{
					...style,
					'--shell-pane-gutter': `${paneGutter}px`,
					'--shell-rail-width': `${rail}px`,
				} as React.CSSProperties
			}
			onFocusCapture={onFocusCapture}
		>
			<aside
				className="shell-project-rail"
				aria-label={settings ? 'settings navigation' : 'project rail'}
				data-focus-region={settings ? undefined : 'rail'}
			>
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
				<h1 className="shell-brand">
					{logoSrc && <img className="official-logo" src={logoSrc} alt="" />}
					<span className="shell-brand-title">{title}</span>
				</h1>
				{sidebar}
			</aside>
			{children}
		</div>
	);
}
