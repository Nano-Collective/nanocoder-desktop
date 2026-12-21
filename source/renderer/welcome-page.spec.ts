import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {WelcomePage, type WelcomePageProps} from '@/renderer/welcome-page';

const reason = 'Nanocoder is not installed or not on PATH';
const props: WelcomePageProps = {
	logoSrc: 'logo.svg',
	projects: [],
	busy: false,
	connecting: false,
	runtime: {
		ok: true,
		value: {
			nodePath: '/opt/node/bin/node',
			nodeVersion: 'v22.1.0',
			cliPath: '/opt/nanocoder/dist/cli.js',
			version: '1.32.0',
			source: 'path',
		},
	},
	setup: null,
	onConnect() {},
	onOpen() {},
	onLocate() {},
	onRuntime() {},
};
const render = (patch: Partial<WelcomePageProps> = {}) =>
	renderToStaticMarkup(createElement(WelcomePage, {...props, ...patch}));

test('a found runtime offers to open a project folder', t => {
	const html = render();
	t.regex(
		html,
		/<button[^>]*welcome-open[^>]*>.*open a project folder<\/button>/,
	);
	t.false(html.includes('set up Nanocoder'));
});

test('a missing runtime replaces the open action with its setup step and reason (CHAT-15)', t => {
	const missing = {
		runtime: {
			ok: false as const,
			error: {code: 'NOT_FOUND' as const, message: reason, retryable: false},
		},
	};
	const source = render({
		...missing,
		setup: {label: 'set up Nanocoder', reason, steps: 'source'},
	});
	t.false(source.includes('open a project folder'));
	t.regex(source, /<button[^>]*welcome-open[^>]*>.*set up Nanocoder<\/button>/);
	t.true(source.includes(reason));
	const packaged = render({
		...missing,
		setup: {label: 'repair bundled runtime', reason, steps: 'packaged'},
	});
	t.regex(
		packaged,
		/<button[^>]*welcome-open[^>]*>.*repair bundled runtime<\/button>/,
	);
});

test('when standalone restoration was declined, welcome offers reopening standalone threads alongside a folder', t => {
	const html = render({onStandalone() {}});
	t.regex(
		html,
		/<button[^>]*welcome-open[^>]*>.*open a project folder<\/button>/,
	);
	t.regex(
		html,
		/<button[^>]*welcome-standalone[^>]*>.*open standalone threads<\/button>/,
	);
});
