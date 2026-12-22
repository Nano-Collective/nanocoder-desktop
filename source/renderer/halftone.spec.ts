import test from 'ava';
import {
	bayerThreshold,
	blurField,
	ditherLevel,
	glyphMask,
	halftonePalette,
	isTextureDot,
	mixColour,
	modulation,
	QUIET_FLOOR,
	quietField,
	type Rgb,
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

test('the quiet area fades back to the full glow at its falloff', t => {
	const field = new Float32Array(30).fill(1);
	quietField(field, 30, 1, {left: 0, top: 0, right: 9, bottom: 0}, 10);
	t.true(Math.abs(field[5] - QUIET_FLOOR) < 1e-6);
	t.true(field[14] > QUIET_FLOOR && field[14] < 1);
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
