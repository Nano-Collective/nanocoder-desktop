import test from 'ava';
import {removeBackground} from '@/renderer/image-edits';

test('CHAT-16 remove only connected background and respect the selected area', t => {
	const pixels = new Uint8ClampedArray(
		Array.from('0000001110010100111000000', n => [+n * 255, 0, 0, 255]).flat(),
	);
	const alpha = (i: number) => pixels[4 * i + 3];
	removeBackground(pixels, 5, 0);
	t.is(alpha(0), 0);
	t.is(alpha(24), 0);
	t.is(alpha(6), 255);
	t.is(alpha(12), 255);
	removeBackground(pixels, 5, 0, {x: 0.5, y: 0.5});
	t.is(alpha(12), 0);
	t.is(alpha(6), 255);
});
