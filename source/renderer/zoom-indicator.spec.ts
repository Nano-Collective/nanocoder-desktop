import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ZoomIndicator} from '@/renderer/zoom-indicator';

test('zoom indicator shows the percentage and a reset button', t => {
	const html = renderToStaticMarkup(
		createElement(ZoomIndicator, {percent: 83, onReset: () => {}}),
	);
	t.regex(html, /role="status"/);
	t.regex(html, />83%</);
	t.regex(html, /<button[^>]*>Reset<\/button>/);
});

test('zoom indicator renders nothing when hidden', t => {
	t.is(
		renderToStaticMarkup(
			createElement(ZoomIndicator, {percent: null, onReset: () => {}}),
		),
		'',
	);
});
