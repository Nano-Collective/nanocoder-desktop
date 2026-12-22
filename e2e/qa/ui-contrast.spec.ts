import test from 'ava';
import {
	composite,
	contrast,
	designColors,
	isKnownGap,
	knownGaps,
	rgb,
	themedColor,
	usedPairs,
} from './ui-contrast';

test('DESIGN colour front matter accepts LF and CRLF without losing either theme', t => {
	for (const newline of ['\n', '\r\n']) {
		t.deepEqual(
			designColors(
				[
					'---',
					'colors:',
					'  primary: "#459bf7"',
					'  primary-light: "#0000ee"',
					'---',
				].join(newline),
			),
			{primary: '#459bf7', 'primary-light': '#0000ee'},
		);
	}
});

test('contrast maths matches WCAG reference black and white', t => {
	t.is(contrast(rgb('#000000'), rgb('#ffffff')), 21);
	t.is(contrast(rgb('#ffffff'), rgb('#ffffff')), 1);
});

test('known-gap exceptions come from the design and stay within its ratios', t => {
	t.is(knownGaps.length, 0);
	for (const gap of knownGaps) {
		const ratio = contrast(
			themedColor(gap.foreground, gap.theme),
			themedColor(gap.background, gap.theme),
		);
		t.true(Math.abs(ratio - gap.ratio) < 0.02);
	}
	t.false(
		isKnownGap(
			themedColor('skill', 'light'),
			themedColor('surface-elevated', 'light'),
			'light',
		),
	);
});

test('55% key hints need a design decision before they can be used', t => {
	const background = themedColor('surface-panel', 'light');
	const hint = composite(themedColor('on-surface', 'light'), background, 0.55);
	t.true(contrast(hint, background) < 4.5);
	t.false(isKnownGap(hint, background, 'light'));
});

test('the approved light running badge pairing passes without an exception', t => {
	const foreground = themedColor('primary', 'light');
	const background = themedColor('surface-panel', 'light');
	t.true(
		usedPairs.some(([fg, bg]) => fg === 'primary' && bg === 'surface-panel'),
	);
	t.true(contrast(foreground, background) >= 4.5);
	t.false(isKnownGap(foreground, background, 'light'));
	t.true(contrast(themedColor('error', 'light'), background) >= 4.5);
});
