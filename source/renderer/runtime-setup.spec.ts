import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RuntimeSetupSteps, runtimeSetup} from '@/renderer/runtime-setup';
import type {IpcResult, NanocoderRuntime} from '@/shared/ipc';

const reason = 'Nanocoder is not installed or not on PATH';
const missing: IpcResult<NanocoderRuntime> = {
	ok: false,
	error: {code: 'NOT_FOUND', message: reason, retryable: false},
};
const found: IpcResult<NanocoderRuntime> = {
	ok: true,
	value: {
		nodePath: '/opt/node/bin/node',
		nodeVersion: 'v22.1.0',
		cliPath: '/opt/nanocoder/dist/cli.js',
		version: '1.32.0',
		source: 'path',
	},
};

test('a missing runtime names its setup step for the kind of build (CHAT-15)', t => {
	t.deepEqual(runtimeSetup(missing, {isPackaged: false}), {
		label: 'set up Nanocoder',
		reason,
		steps: 'source',
	});
	t.deepEqual(runtimeSetup(missing, {isPackaged: true}), {
		label: 'repair bundled runtime',
		reason,
		steps: 'packaged',
	});
	const old: IpcResult<NanocoderRuntime> = {
		ok: false,
		error: {code: 'UNSUPPORTED', message: 'too old', retryable: false},
	};
	t.is(runtimeSetup(old, {isPackaged: false})?.steps, 'source');
});

test('no setup step while the runtime is found or still loading', t => {
	t.is(runtimeSetup(found, {isPackaged: false}), null);
	t.is(runtimeSetup(null, {isPackaged: false}), null);
});

test('a refusal that installing cannot fix, or an unknown build, only points to the runtime details', t => {
	const unavailable: IpcResult<NanocoderRuntime> = {
		ok: false,
		error: {
			code: 'DENIED',
			message: 'The project root is unavailable',
			retryable: false,
		},
	};
	for (const build of [{isPackaged: true}, {isPackaged: false}])
		t.deepEqual(runtimeSetup(unavailable, build), {
			label: 'review runtime',
			reason: 'The project root is unavailable',
			steps: null,
		});
	t.deepEqual(runtimeSetup(missing, null), {
		label: 'review runtime',
		reason,
		steps: null,
	});
});

test('setup steps give local instructions for each kind of build', t => {
	const source = renderToStaticMarkup(
		createElement(RuntimeSetupSteps, {packaged: false}),
	);
	t.true(
		source.includes('<code>npm install -g @nanocollective/nanocoder</code>'),
	);
	t.true(source.includes('<code>NANOCODER_DESKTOP_CLI</code>'));
	t.true(source.includes('<code>NANOCODER_DESKTOP_NODE</code>'));
	t.true(source.includes('check again'));
	t.false(source.includes('reinstall Nanocoder Desktop'));
	const packaged = renderToStaticMarkup(
		createElement(RuntimeSetupSteps, {packaged: true}),
	);
	t.true(packaged.includes('reinstall Nanocoder Desktop'));
	t.true(packaged.includes('<code>NANOCODER_DESKTOP_CLI</code>'));
	t.false(packaged.includes('npm install'));
});
