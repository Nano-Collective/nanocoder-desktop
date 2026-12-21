import test from 'ava';
import {createElement, createRef} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ArrivalHeading, ArrivalStage} from '@/renderer/arrival-stage';

const composer = createRef<HTMLElement>();

test('an empty thread sits over a still halftone between corner crosses, hidden from assistive technology', t => {
	const html = renderToStaticMarkup(createElement(ArrivalStage, {composer}));
	t.regex(html, /^<div class="arrival-backdrop" aria-hidden="true">/);
	t.regex(
		html,
		/<canvas class="halftone arrival-halftone" aria-hidden="true" data-motion="still">/,
	);
	t.is(html.split('halftone-cross ').length - 1, 4);
	t.false(html.includes('<button'));
});

test('with no provider yet, a quiet strip offers to connect one through the provider dialog', t => {
	const html = renderToStaticMarkup(
		createElement(ArrivalStage, {composer, onAddProvider() {}}),
	);
	const strip = html.match(/<button[^>]*class="provider-strip"[^>]*>/)?.[0];
	t.truthy(strip);
	t.true(strip?.includes('type="button"'));
	t.true(strip?.includes('aria-haspopup="dialog"'));
	t.true(strip?.includes('aria-label="Connect a provider"'));
	const note = html.match(
		/<span class="provider-strip-note" id="([^"]+)">Local or cloud models via Nanocoder<\/span>/,
	);
	t.truthy(note);
	t.true(strip?.includes(`aria-describedby="${note?.[1]}"`));
	t.true(
		html.includes(
			'<span class="provider-strip-title">Connect a provider</span>',
		),
	);
	const marks = html.match(
		/<span class="provider-strip-marks" aria-hidden="true">(.*?)<\/span>/,
	)?.[1];
	t.is(marks?.split('<img class="provider-logo"').length, 6);
	t.notRegex(marks ?? '', /alt="[^"]/, 'marks are decorative');
});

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

test('the heading pairs the official logo with one plain question and no prompt starters', t => {
	const html = renderToStaticMarkup(
		createElement(ArrivalHeading, {logoSrc: 'app://logo.png'}),
	);
	t.true(
		html.endsWith(
			'<div class="arrival-heading"><img class="arrival-logo" src="app://logo.png" alt="" width="40" height="40"/><h2>What should we work on?</h2></div>',
		),
	);
});
