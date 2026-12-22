import test from 'ava';
import {
	bayerThreshold,
	blurField,
	ditherLevel,
	glowField,
	glyphMask,
	halftonePalette,
	isTextureDot,
	mixColour,
	modulation,
	parseColour,
	placeGlyph,
	placeStageGlyph,
	quietField,
	type Rgb,
	renderFrame,
} from '@/renderer/halftone';

const tokens = {
	surface: [22, 22, 22] as Rgb,
	surfaceElevated: [38, 38, 38] as Rgb,
	primarySoft: [32, 42, 59] as Rgb,
	primary: [122, 162, 247] as Rgb,
	onSurface: [230, 230, 230] as Rgb,
};

test('the Bayer thresholds cover sixteen even steps strictly inside 0 to 1', t => {
	const values = new Set<number>();
	for (let y = 0; y < 4; y++)
		for (let x = 0; x < 4; x++) values.add(bayerThreshold(x, y));
	t.is(values.size, 16);
	t.true([...values].every(value => value > 0 && value < 1));
	t.is(bayerThreshold(5, 6), bayerThreshold(1, 2));
});

test('the mark sits in the bottom right and keeps a block from the edges small', t => {
	const {block, left, top} = placeGlyph(410, 252);
	t.is(block, 25);
	t.true(left + 8 * block <= 410);
	t.true(top + 4 * block <= 252);
	t.true(410 - (left + 8 * block) < block);
	t.true(252 - (top + 4 * block) < block);
});

test('the empty thread mark fits the space under the composer with room for its halo', t => {
	for (const [cols, rows] of [
		[314, 72],
		[270, 45],
		[92, 75],
	]) {
		const {block, left, top} = placeStageGlyph(cols, rows);
		t.true(left >= 0 && top > 0);
		t.true(left + 8 * block < cols);
		t.true(top + 4 * block < rows);
		t.true(block * 4 >= Math.min(rows * 0.7, cols * 0.2));
	}
});

test('the mask draws the NC glyph rows', t => {
	const placement = {block: 2, left: 0, top: 0};
	const mask = glyphMask(16, 8, placement);
	const row = (y: number) =>
		[...mask.slice(y * 16, y * 16 + 16)]
			.filter((_, x) => x % 2 === 0)
			.map(value => (value ? '#' : '.'))
			.join('');
	t.deepEqual([0, 2, 4, 6].map(row), [
		'#..#.###',
		'##.#.#..',
		'#.##.#..',
		'#..#.###',
	]);
});

test('the mask clips a mark that runs past the edges', t => {
	const mask = glyphMask(4, 4, {block: 3, left: -2, top: -2});
	t.is(mask.length, 16);
	t.is(mask[0], 1);
});

test('blurring keeps the total and spreads a point evenly', t => {
	const source = new Float32Array(21 * 21);
	source[10 * 21 + 10] = 1;
	const blurred = blurField(source, 21, 21, 2, 2);
	const total = blurred.reduce((sum, value) => sum + value, 0);
	t.true(Math.abs(total - 1) < 1e-5);
	t.is(blurred[10 * 21 + 8], blurred[10 * 21 + 12]);
	t.is(blurred[0], 0);
});

test('the glow is strongest on the strokes and fades to nothing far from them', t => {
	const cols = 200;
	const rows = 120;
	const field = glowField(cols, rows);
	const {block, left, top} = placeGlyph(cols, rows);
	const row = top + Math.floor(block / 2);
	const stroke = field[row * cols + left + Math.floor(block / 2)];
	// A block to the left of the mark, outside every stroke.
	const beside = field[row * cols + left - block];
	t.true(stroke > 0.75);
	t.true(beside < stroke / 2);
	t.is(field[0], 0);
	t.true(field.every(value => value >= 0 && value <= 1));
});

test('a faint glow keeps the shape of the full one below the pale core', t => {
	const cols = 200;
	const rows = 120;
	const full = glowField(cols, rows);
	const faint = glowField(cols, rows, 0.45);
	t.true(
		faint.every((value, index) => Math.abs(value - full[index] * 0.45) < 1e-6),
	);
	for (let y = 0; y < rows; y++)
		for (let x = 0; x < cols; x++)
			t.true(ditherLevel(faint[y * cols + x], 4, x, y) <= 2);
});

test('the quiet area clears both glow and grain without dimming the distant mark', t => {
	const glow = new Float32Array(16);
	glow[1] = glow[15] = 1;
	const visibility = new Float32Array(16).fill(1);
	quietField(visibility, 16, 1, {left: 0, top: 0, right: 4, bottom: 0}, 6);
	const pixels = new Uint8ClampedArray(16 * 4).fill(255);
	for (const time of [0, 1500, 2900, 4400]) {
		renderFrame(
			pixels,
			glow,
			16,
			1,
			10,
			halftonePalette(tokens, false),
			time,
			visibility,
		);
		for (let x = 0; x <= 4; x++) t.is(pixels[x * 4 + 3], 0);
		t.is(pixels[15 * 4 + 3], 255);
	}
});

test('the quiet area fades back to the full glow at its falloff', t => {
	const field = new Float32Array(30).fill(1);
	quietField(field, 30, 1, {left: 0, top: 0, right: 9, bottom: 0}, 10);
	t.is(field[5], 0);
	t.is(field[14], 0.5);
	t.is(field[25], 1);
});

test('motion only ever dims the glow', t => {
	for (let time = 0; time < 12000; time += 250)
		for (let x = 0; x < 40; x += 3) {
			const value = modulation(x, x * 2, 20, time);
			t.true(value <= 1 && value >= 0.8 * 0.8);
		}
});

test('dithering spans the levels and never passes the last one', t => {
	t.is(ditherLevel(0, 4, 0, 0), 0);
	t.is(ditherLevel(1, 4, 3, 3), 3);
	t.is(ditherLevel(2, 4, 1, 1), 3);
	let raised = 0;
	for (let y = 0; y < 4; y++)
		for (let x = 0; x < 4; x++) raised += ditherLevel(0.5 / 3, 4, x, y);
	t.is(raised, 8);
});

test('the grain covers an eighth of the cells', t => {
	let dots = 0;
	for (let y = 0; y < 64; y++)
		for (let x = 0; x < 64; x++) if (isTextureDot(x, y)) dots++;
	t.is(dots, (64 * 64) / 8);
});

test('a frame paints glow, grain and transparent surface cells', t => {
	const cols = 8;
	const rows = 1;
	const field = new Float32Array([1, 0, 0, 0, 0, 0, 0, 0]);
	const pixels = new Uint8ClampedArray(cols * rows * 4).fill(9);
	const palette = halftonePalette(tokens, false);
	renderFrame(
		pixels,
		field,
		cols,
		rows,
		10,
		palette,
		1500,
		new Float32Array(cols * rows).fill(1),
	);
	t.true(pixels[3] === 255 && pixels[0] > 0);
	// (0, 0) is lit, (4, 0) is grain and (1, 0) is bare surface.
	t.deepEqual([...pixels.slice(16, 20)], [...palette.texture, 255]);
	t.is(pixels[7], 0);
});

test('colours parse from the generated hex tokens', t => {
	t.deepEqual(parseColour('#7aa2f7'), [122, 162, 247]);
	t.deepEqual(parseColour(' #e6e6e626 '), [230, 230, 230]);
	t.deepEqual(parseColour('#fff'), [255, 255, 255]);
	t.is(parseColour('rgb(1, 2, 3)'), null);
	t.is(parseColour(''), null);
});

test('the dark palette ends on a pale core and the light one on primary', t => {
	const dark = halftonePalette(tokens, false);
	t.is(dark.levels.length, 4);
	t.deepEqual(
		dark.levels[3],
		mixColour(tokens.primary, tokens.onSurface, 0.45),
	);
	t.deepEqual(dark.levels[1], tokens.primarySoft);
	const light = halftonePalette(tokens, true);
	t.is(light.levels.length, 4);
	t.deepEqual(light.levels[1], tokens.primarySoft);
	t.deepEqual(light.levels[3], tokens.primary);
	t.deepEqual(light.texture, [30, 30, 30]);
});
