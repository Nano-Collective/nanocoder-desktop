import {readFileSync} from 'node:fs';
import type {Page} from '@playwright/test';
import {parse} from 'yaml';

type Rgb = [number, number, number];
type Pair = readonly [string, string];

export const usedPairs: readonly Pair[] = [
	['on-surface', 'surface'],
	['on-surface', 'surface-panel'],
	['on-surface', 'surface-elevated'],
	['on-surface-muted', 'surface'],
	['on-surface-muted', 'surface-panel'],
	['on-surface-muted', 'surface-elevated'],
	['on-surface-muted', 'primary-soft'],
	['on-surface', 'primary-soft'],
	['primary', 'surface'],
	['primary', 'surface-panel'],
	['primary', 'surface-elevated'],
	['success', 'surface'],
	['success', 'surface-panel'],
	['warning', 'surface'],
	['warning', 'surface-elevated'],
	['error', 'surface'],
	['error', 'surface-panel'],
	['error', 'surface-elevated'],
];

const design = readFileSync(
	new URL('../../DESIGN.md', import.meta.url),
	'utf8',
);
export function designColors(markdown: string): Record<string, string> {
	return (
		parse(/^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1] ?? '') as {
			colors: Record<string, string>;
		}
	).colors;
}
const colors = designColors(design);

export const knownGaps = [
	...design.matchAll(
		/\| `([^`]+)` on `([^`]+)`[^|\n]*\| (dark|light) \| ([\d.]+):1 \|/g,
	),
].map(([, foreground, background, theme, ratio]) => ({
	foreground,
	background,
	theme,
	ratio: Number(ratio),
}));

export function rgb(hex: string): Rgb {
	return [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

export function composite(fg: Rgb, bg: Rgb, opacity: number): Rgb {
	return fg.map((v, i) => v * opacity + bg[i] * (1 - opacity)) as Rgb;
}

export function contrast(fg: Rgb, bg: Rgb): number {
	const luminance = (values: Rgb) =>
		values
			.map(v => v / 255)
			.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
			.reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
	const a = luminance(fg);
	const b = luminance(bg);
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function themedColor(name: string, theme: string): Rgb {
	return rgb(colors[`${name}${theme === 'light' ? '-light' : ''}`]);
}

export function isKnownGap(fg: Rgb, bg: Rgb, theme: string): boolean {
	return knownGaps.some(
		gap =>
			gap.theme === theme &&
			JSON.stringify(fg) ===
				JSON.stringify(themedColor(gap.foreground, theme)) &&
			JSON.stringify(bg) === JSON.stringify(themedColor(gap.background, theme)),
	);
}

export async function visibleTextContrast(page: Page, theme: string) {
	await page.evaluate(() =>
		Promise.allSettled(
			document
				.getAnimations()
				.filter(
					animation =>
						(animation instanceof CSSAnimation &&
							['editor-in', 'surface-in', 'panel-in'].includes(
								animation.animationName,
							)) ||
						(animation instanceof CSSTransition &&
							animation.effect instanceof KeyframeEffect &&
							animation.effect.target?.closest('.workbench-bar')),
				)
				.map(animation => animation.finished),
		),
	);
	const samples = await page.evaluate(() => {
		const parseColor = (color: string) => {
			const channels = color.match(/[\d.]+/g)?.map(Number) ?? [];
			if (color.startsWith('color(srgb'))
				for (let i = 0; i < 3; i++) channels[i] *= 255;
			return channels;
		};
		const samples: {
			text: string;
			fg: [number, number, number];
			bg: [number, number, number];
		}[] = [];
		const walker = document.createTreeWalker(
			document.body,
			NodeFilter.SHOW_TEXT,
		);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const element = node.parentElement;
			if (!element || !node.textContent?.trim()) continue;
			if (element.closest('.overlay-sr-only')) continue;
			if (
				!element.checkVisibility({
					checkVisibilityCSS: true,
					checkOpacity: true,
				})
			) {
				continue;
			}
			const style = getComputedStyle(element);
			let ancestor: Element | null = element;
			const background = [0, 0, 0];
			let remaining = 1;
			let opacity = 1;
			while (ancestor) {
				const parentStyle = getComputedStyle(ancestor);
				opacity *= Number(parentStyle.opacity);
				if (remaining > 0) {
					let color = parseColor(parentStyle.backgroundColor);
					if (
						ancestor.classList.contains('shell-project-rail') &&
						color[3] === 0
					) {
						// The dark rail's lightest stop is in its base gradient, not backgroundColor.
						const base = parentStyle.backgroundImage
							.split('linear-gradient(')
							.at(1);
						const stop = base?.match(/(?:rgba?|color)\([^)]+\)/)?.[0];
						if (stop) color = parseColor(stop);
					}
					const alpha = color[3] ?? 1;
					for (let i = 0; i < 3; i++)
						background[i] += remaining * alpha * color[i];
					remaining *= 1 - alpha;
				}
				ancestor = ancestor.parentElement;
			}
			const color = parseColor(style.color);
			// Bound the native material by both desktop extremes.
			for (const desktop of remaining ? [0, 255] : [0]) {
				const bg = background.map(channel => channel + desktop * remaining);
				const alpha = (color[3] ?? 1) * opacity;
				samples.push({
					text: node.textContent.trim().slice(0, 60),
					fg: color
						.slice(0, 3)
						.map((value, i) => value * alpha + bg[i] * (1 - alpha)) as [
						number,
						number,
						number,
					],
					bg: bg as [number, number, number],
				});
			}
		}
		return samples;
	});
	return samples
		.map(sample => ({...sample, ratio: contrast(sample.fg, sample.bg)}))
		.filter(
			sample => sample.ratio < 4.5 && !isKnownGap(sample.fg, sample.bg, theme),
		);
}
