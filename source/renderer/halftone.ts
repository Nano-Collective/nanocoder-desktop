// The first-run background: the NC mark as an ordered-dither glow on a grid of square cells.

export const HALFTONE_CELL = 3;
// A still frame at full breath, for reduced motion.
export const HALFTONE_STILL_TIME = 1500;

const NC_GLYPH = ['#..#.###', '##.#.#..', '#.##.#..', '#..#.###'] as const;

const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export type Rgb = readonly [number, number, number];

export interface CellRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface GlyphPlacement {
	block: number;
	left: number;
	top: number;
}

export interface HalftonePalette {
	// Index 0 is the bare surface and is never painted.
	levels: readonly Rgb[];
	texture: Rgb;
}

export function bayerThreshold(x: number, y: number): number {
	return (BAYER_4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
}

/** The mark sits in the bottom right corner, a fifth of a block from both edges. */
export function placeGlyph(cols: number, rows: number): GlyphPlacement {
	const block = Math.max(6, Math.round(Math.min(cols * 0.06, rows * 0.1)));
	return {
		block,
		left: cols - Math.round(block * 8.2),
		top: rows - Math.round(block * 4.2),
	};
}

/** The empty thread has a shallow band below the draft, with space for half a block of glow. */
export function placeStageGlyph(cols: number, rows: number): GlyphPlacement {
	const block = Math.max(1, Math.floor(Math.min(cols * 0.06, rows / 5)));
	return {
		block,
		left: cols - Math.round(block * 8.5),
		top: rows - Math.round(block * 4.5),
	};
}

function boxBlurPass(
	source: Float32Array,
	cols: number,
	rows: number,
	radius: number,
	horizontal: boolean,
): Float32Array {
	const out = new Float32Array(source.length);
	const length = horizontal ? cols : rows;
	const lines = horizontal ? rows : cols;
	const width = radius * 2 + 1;
	for (let line = 0; line < lines; line++) {
		const at = (step: number) =>
			horizontal ? line * cols + step : step * cols + line;
		let sum = 0;
		for (let step = 0; step <= Math.min(radius, length - 1); step++)
			sum += source[at(step)];
		for (let step = 0; step < length; step++) {
			out[at(step)] = sum / width;
			const enter = step + radius + 1;
			const leave = step - radius;
			if (enter < length) sum += source[at(enter)];
			if (leave >= 0) sum -= source[at(leave)];
		}
	}
	return out;
}

/** Repeated separable box blur, which approaches a Gaussian; cells beyond the edges count as dark. */
export function blurField(
	source: Float32Array,
	cols: number,
	rows: number,
	radius: number,
	passes: number,
): Float32Array {
	let field = source;
	for (let pass = 0; pass < passes; pass++) {
		field = boxBlurPass(field, cols, rows, radius, true);
		field = boxBlurPass(field, cols, rows, radius, false);
	}
	return field;
}

export function glyphMask(
	cols: number,
	rows: number,
	placement: GlyphPlacement,
): Float32Array {
	const mask = new Float32Array(cols * rows);
	const {block, left, top} = placement;
	NC_GLYPH.forEach((line, row) => {
		for (let column = 0; column < line.length; column++) {
			if (line[column] !== '#') continue;
			const x0 = Math.max(0, left + column * block);
			const x1 = Math.min(cols, left + (column + 1) * block);
			const y0 = Math.max(0, top + row * block);
			const y1 = Math.min(rows, top + (row + 1) * block);
			for (let y = y0; y < y1; y++) mask.fill(1, y * cols + x0, y * cols + x1);
		}
	});
	return mask;
}

/** Glow strength per cell from 0 to strength: a soft core on the strokes and a wide halo around them. */
export function glowField(
	cols: number,
	rows: number,
	strength = 1,
	placement = placeGlyph(cols, rows),
): Float32Array {
	const mask = glyphMask(cols, rows, placement);
	const core = blurField(
		mask,
		cols,
		rows,
		Math.max(1, Math.round(placement.block * 0.12)),
		2,
	);
	const halo = blurField(
		mask,
		cols,
		rows,
		Math.max(2, Math.round(placement.block * 0.7)),
		3,
	);
	const field = new Float32Array(mask.length);
	for (let index = 0; index < field.length; index++)
		field[index] =
			Math.min(1, core[index] * 0.62 + halo[index] * 0.72) * strength;
	return field;
}

/** Fade the mark and its grain together, keeping overlapping quiet areas clear. */
export function quietField(
	visibility: Float32Array,
	cols: number,
	rows: number,
	quiet: CellRect,
	falloff: number,
): void {
	const radius = Math.max(1, falloff);
	const left = Math.max(0, Math.floor(quiet.left - radius));
	const right = Math.min(cols, Math.ceil(quiet.right + radius));
	const top = Math.max(0, Math.floor(quiet.top - radius));
	const bottom = Math.min(rows, Math.ceil(quiet.bottom + radius));
	for (let y = top; y < bottom; y++) {
		const dy = Math.max(quiet.top - y, 0, y - quiet.bottom);
		for (let x = left; x < right; x++) {
			const index = y * cols + x;
			const dx = Math.max(quiet.left - x, 0, x - quiet.right);
			visibility[index] = Math.min(
				visibility[index],
				Math.hypot(dx, dy) / radius,
			);
		}
	}
}

/** A slow breath and a drifting wave, never above 1, so motion only ever dims the field. */
export function modulation(
	x: number,
	y: number,
	block: number,
	time: number,
): number {
	const breath = 0.9 + 0.1 * Math.sin((time / 6000) * 2 * Math.PI);
	const wave =
		0.9 + 0.1 * Math.sin(((x + y * 0.6) / block) * 1.7 - time * 0.0011);
	return breath * wave;
}

export function ditherLevel(
	value: number,
	levels: number,
	x: number,
	y: number,
): number {
	const scaled = Math.max(0, Math.min(1, value)) * (levels - 1);
	const base = Math.floor(scaled);
	return base + (scaled - base > bayerThreshold(x, y) ? 1 : 0);
}

/** The faint background grain: every other cell, thinned by the Bayer pattern to an eighth. */
export function isTextureDot(x: number, y: number): boolean {
	return (x & 1) === 0 && (y & 1) === 0 && bayerThreshold(x >> 1, y >> 1) < 0.5;
}

/** Paints one frame of RGBA cells; unpainted cells stay transparent over the surface. */
export function renderFrame(
	pixels: Uint8ClampedArray,
	field: Float32Array,
	cols: number,
	rows: number,
	block: number,
	palette: HalftonePalette,
	time: number,
	visibility: Float32Array,
): void {
	const count = palette.levels.length;
	for (let y = 0; y < rows; y++) {
		for (let x = 0; x < cols; x++) {
			const index = y * cols + x;
			const opacity = visibility[index];
			const value = field[index] * opacity;
			const level =
				value > 0
					? ditherLevel(value * modulation(x, y, block, time), count, x, y)
					: 0;
			const colour =
				level > 0
					? palette.levels[level]
					: isTextureDot(x, y)
						? palette.texture
						: null;
			const offset = index * 4;
			if (colour) {
				pixels[offset] = colour[0];
				pixels[offset + 1] = colour[1];
				pixels[offset + 2] = colour[2];
				pixels[offset + 3] = level > 0 ? 255 : 255 * opacity;
			} else pixels[offset + 3] = 0;
		}
	}
}

export function parseColour(value: string): Rgb | null {
	const hex = value.trim().match(/^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i)?.[1];
	if (!hex) return null;
	const full =
		hex.length === 3
			? [...hex].map(digit => digit + digit).join('')
			: hex.slice(0, 6);
	return [
		Number.parseInt(full.slice(0, 2), 16),
		Number.parseInt(full.slice(2, 4), 16),
		Number.parseInt(full.slice(4, 6), 16),
	];
}

export function mixColour(from: Rgb, to: Rgb, amount: number): Rgb {
	return [0, 1, 2].map(channel =>
		Math.round(from[channel] + (to[channel] - from[channel]) * amount),
	) as unknown as Rgb;
}

export interface HalftoneTokens {
	surface: Rgb;
	surfaceElevated: Rgb;
	primarySoft: Rgb;
	primary: Rgb;
	onSurface: Rgb;
}

/** Dark climbs from primary soft through primary to a pale core; light climbs to full primary. */
export function halftonePalette(
	tokens: HalftoneTokens,
	light: boolean,
): HalftonePalette {
	const levels: Rgb[] = light
		? [
				tokens.surface,
				tokens.primarySoft,
				mixColour(tokens.primarySoft, tokens.primary, 0.45),
				tokens.primary,
			]
		: [
				tokens.surface,
				tokens.primarySoft,
				tokens.primary,
				mixColour(tokens.primary, tokens.onSurface, 0.45),
			];
	return {
		levels,
		texture: mixColour(tokens.surface, tokens.surfaceElevated, 0.5),
	};
}
