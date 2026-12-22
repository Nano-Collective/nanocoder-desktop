import test from 'ava';
import {createElement, createRef} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ArrivalStage} from '@/renderer/arrival-stage';

const composer = createRef<HTMLElement>();

test('without interactive provider setup, terminal guidance stays quiet and non-interactive', t => {
	const html = renderToStaticMarkup(
		createElement(ArrivalStage, {composer, terminalProviderSetup: true}),
	).replaceAll('<!-- -->', '');
	t.false(html.includes('<button'));
	t.true(
		html.includes(
			'<p class="arrival-provider-note">Need a provider? Run <code>nanocoder</code> in a terminal and enter <code>/settings providers</code>.</p>',
		),
	);
	const withStrip = renderToStaticMarkup(
		createElement(ArrivalStage, {
			composer,
			onAddProvider() {},
			terminalProviderSetup: true,
		}),
	);
	t.true(withStrip.includes('class="provider-strip"'));
	t.false(withStrip.includes('arrival-provider-note'));
});
