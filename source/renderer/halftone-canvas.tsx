import * as React from 'react';
import {
	glowField,
	HALFTONE_CELL,
	HALFTONE_STILL_TIME,
	type HalftonePalette,
	halftonePalette,
	parseColour,
	placeGlyph,
	quietField,
	renderFrame,
} from '@/renderer/halftone';

// About fifteen frames a second is enough for a slow glow.
const FRAME_INTERVAL = 66;
const QUIET_PADDING = 20;

function prefersReducedMotion(): boolean {
	return (
		typeof window !== 'undefined' &&
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(prefers-reduced-motion: reduce)').matches
	);
}

// Null when a token cannot be read, and then the decorative background stays bare.
function readPalette(): HalftonePalette | null {
	const style = getComputedStyle(document.documentElement);
	const read = (name: string) => parseColour(style.getPropertyValue(name));
	const surface = read('--colors-surface');
	const surfaceElevated = read('--colors-surface-elevated');
	const primarySoft = read('--colors-primary-soft');
	const primary = read('--colors-primary');
	const onSurface = read('--colors-on-surface');
	if (!surface || !surfaceElevated || !primarySoft || !primary || !onSurface)
		return null;
	return halftonePalette(
		{surface, surfaceElevated, primarySoft, primary, onSurface},
		document.documentElement.dataset.theme === 'light',
	);
}

/** The dithered NC mark filling its parent, dimmed behind each quiet element. */
export function Halftone({
	className,
	quiet,
	still: alwaysStill = false,
	strength = 1,
	place = placeGlyph,
}: {
	className: string;
	quiet: readonly React.RefObject<HTMLElement | null>[];
	// One frame and no animation, whatever the motion preference.
	still?: boolean;
	strength?: number;
	place?: typeof placeGlyph;
}) {
	const canvas = React.useRef<HTMLCanvasElement>(null);
	const [reduced, setReduced] = React.useState(prefersReducedMotion);
	const still = alwaysStill || reduced;
	React.useEffect(() => {
		if (typeof window.matchMedia !== 'function') return;
		const media = window.matchMedia('(prefers-reduced-motion: reduce)');
		const change = () => setReduced(media.matches);
		media.addEventListener('change', change);
		return () => media.removeEventListener('change', change);
	}, []);

	React.useEffect(() => {
		const element = canvas.current;
		const host = element?.parentElement;
		const context = element?.getContext('2d');
		if (!element || !host || !context) return;
		let palette = readPalette();
		let grid: {
			cols: number;
			rows: number;
			block: number;
			glow: Float32Array;
			visibility: Float32Array;
			image: ImageData;
		} | null = null;
		const draw = (time: number) => {
			if (!grid || !palette) return;
			renderFrame(
				grid.image.data,
				grid.glow,
				grid.cols,
				grid.rows,
				grid.block,
				palette,
				still ? HALFTONE_STILL_TIME : time,
				grid.visibility,
			);
			context.putImageData(grid.image, 0, 0);
		};
		const quieten = () => {
			if (!grid) return;
			grid.visibility.fill(1);
			const origin = host.getBoundingClientRect();
			for (const area of quiet) {
				const box = area.current?.getBoundingClientRect();
				if (!box) continue;
				quietField(
					grid.visibility,
					grid.cols,
					grid.rows,
					{
						left: (box.left - origin.left - QUIET_PADDING) / HALFTONE_CELL,
						top: (box.top - origin.top - QUIET_PADDING) / HALFTONE_CELL,
						right: (box.right - origin.left + QUIET_PADDING) / HALFTONE_CELL,
						bottom: (box.bottom - origin.top + QUIET_PADDING) / HALFTONE_CELL,
					},
					grid.block * 0.8,
				);
			}
		};
		const layout = () => {
			const cols = Math.ceil(host.clientWidth / HALFTONE_CELL);
			const rows = Math.ceil(host.clientHeight / HALFTONE_CELL);
			if (cols === 0 || rows === 0) {
				grid = null;
				return;
			}
			if (!grid || grid.cols !== cols || grid.rows !== rows) {
				element.width = cols;
				element.height = rows;
				element.style.width = `${cols * HALFTONE_CELL}px`;
				element.style.height = `${rows * HALFTONE_CELL}px`;
				const placement = place(cols, rows);
				const glow = glowField(cols, rows, strength, placement);
				grid = {
					cols,
					rows,
					block: placement.block,
					glow,
					visibility: new Float32Array(glow.length),
					image: context.createImageData(cols, rows),
				};
			}
			quieten();
			draw(performance.now());
		};
		const resize = new ResizeObserver(layout);
		resize.observe(host);
		// A sibling that grows moves the quiet element without resizing it.
		for (const area of quiet)
			for (const node of area.current?.parentElement?.children ?? [])
				resize.observe(node);
		const scope = host.parentElement;
		scope?.addEventListener('scroll', layout, {capture: true, passive: true});
		const theme = new MutationObserver(() => {
			palette = readPalette();
			draw(performance.now());
		});
		theme.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme'],
		});
		layout();
		let frame = 0;
		let last = 0;
		if (!still) {
			const tick = (time: number) => {
				frame = requestAnimationFrame(tick);
				if (time - last < FRAME_INTERVAL) return;
				last = time;
				draw(time);
			};
			frame = requestAnimationFrame(tick);
		}
		return () => {
			cancelAnimationFrame(frame);
			resize.disconnect();
			theme.disconnect();
			scope?.removeEventListener('scroll', layout, {capture: true});
		};
	}, [still, quiet, strength, place]);

	return (
		<canvas
			ref={canvas}
			className={`halftone ${className}`}
			aria-hidden="true"
			data-motion={still ? 'still' : 'live'}
		/>
	);
}

/** Four hairline crosses, inset from the corners of the positioned parent. */
export function Crosshairs() {
	return (
		<>
			{(['tl', 'tr', 'bl', 'br'] as const).map(corner => (
				<span
					key={corner}
					className={`halftone-cross halftone-cross--${corner}`}
					aria-hidden="true"
				/>
			))}
		</>
	);
}
