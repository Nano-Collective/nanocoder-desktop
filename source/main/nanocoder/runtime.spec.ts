import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	bundledRuntimePaths,
	cliFromShim,
	pathDirectories,
	resolveNanocoder,
} from '@/main/nanocoder/runtime';

const temps: string[] = [];
const v22 = async () => 'v22.20.0';

function tempDir(): string {
	const dir = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-runtime-')),
	);
	temps.push(dir);
	return dir;
}

function makePackage(
	root: string,
	{name = '@nanocollective/nanocoder', version = '1.32.0'} = {},
): string {
	mkdirSync(path.join(root, 'dist'), {recursive: true});
	const cli = path.join(root, 'dist', 'cli.js');
	writeFileSync(cli, '');
	chmodSync(cli, 0o755);
	writeFileSync(
		path.join(root, 'package.json'),
		JSON.stringify({name, version, bin: {nanocoder: 'dist/cli.js'}}),
	);
	return cli;
}

function makeFile(file: string, content = ''): string {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, content);
	chmodSync(file, 0o755);
	return file;
}

const symlinkTest = process.platform === 'win32' ? test.skip : test;

symlinkTest(
	'discovered 1.31.x is refused before even a Node version probe (ACP-04 ACP-20)',
	async t => {
		const prefix = tempDir();
		const cli = makePackage(path.join(prefix, 'nanocoder'), {
			version: '1.31.0',
		});
		mkdirSync(path.join(prefix, 'bin'));
		symlinkSync(cli, path.join(prefix, 'bin', 'nanocoder'));
		let probes = 0;
		const result = await resolveNanocoder({
			env: {
				PATH: path.join(prefix, 'bin'),
				NANOCODER_DESKTOP_NODE: process.execPath,
			},
			platform: process.platform,
			untrustedRoots: [],
			readNodeVersion: async () => {
				probes++;
				return 'v22.0.0';
			},
		});
		t.false(result.ok);
		if (!result.ok) {
			t.is(result.code, 'UNSUPPORTED');
			t.regex(result.message, /1\.31.*NANOCODER_DESKTOP_CLI.*trust/);
		}
		t.is(probes, 0);
	},
);

test.after.always(() => {
	for (const dir of temps) rmSync(dir, {recursive: true, force: true});
});

symlinkTest('resolves an npm global install linked from PATH', async t => {
	const prefix = tempDir();
	const cli = makePackage(
		path.join(prefix, 'lib', 'node_modules', '@nanocollective', 'nanocoder'),
	);
	mkdirSync(path.join(prefix, 'bin'));
	symlinkSync(
		'../lib/node_modules/@nanocollective/nanocoder/dist/cli.js',
		path.join(prefix, 'bin', 'nanocoder'),
	);
	symlinkSync(process.execPath, path.join(prefix, 'bin', 'node'));

	const result = await resolveNanocoder({
		env: {PATH: path.join(prefix, 'bin')},
		platform: process.platform,
		untrustedRoots: [],
	});

	t.true(result.ok);
	if (result.ok) {
		t.is(result.runtime.cliPath, cli);
		t.is(result.runtime.version, '1.32.0');
		t.is(result.runtime.source, 'path');
		t.is(result.runtime.nodePath, realpathSync(process.execPath));
		t.regex(result.runtime.nodeVersion, /^v\d+\./);
	}
});

test('follows the Windows npm .cmd wrapper without running it', async t => {
	const prefix = tempDir();
	const cli = makePackage(
		path.join(prefix, 'node_modules', '@nanocollective', 'nanocoder'),
	);
	makeFile(
		path.join(prefix, 'nanocoder.cmd'),
		'@ECHO off\r\nGOTO start\r\n:start\r\n"%_prog%"  "%dp0%\\node_modules\\@nanocollective\\nanocoder\\dist\\cli.js" %*\r\n',
	);
	makeFile(path.join(prefix, 'node.exe'));

	const result = await resolveNanocoder({
		env: {Path: prefix},
		platform: 'win32',
		untrustedRoots: [],
		readNodeVersion: v22,
	});

	t.true(result.ok);
	if (result.ok) {
		t.is(result.runtime.cliPath, cli);
		t.is(result.runtime.nodePath, path.join(prefix, 'node.exe'));
	}
});

test('refuses a nanocoder inside the project folder', async t => {
	const project = tempDir();
	makePackage(
		path.join(project, 'node_modules', '@nanocollective', 'nanocoder'),
	);
	makeFile(
		path.join(project, 'node_modules', '.bin', 'nanocoder'),
		'#!/bin/sh\nexec node "$basedir/../@nanocollective/nanocoder/dist/cli.js" "$@"\n',
	);

	const result = await resolveNanocoder({
		env: {PATH: path.join(project, 'node_modules', '.bin')},
		platform: process.platform,
		untrustedRoots: [project],
		readNodeVersion: v22,
	});

	const cli = realpathSync(
		path.join(
			project,
			'node_modules',
			'@nanocollective',
			'nanocoder',
			'dist',
			'cli.js',
		),
	);
	t.deepEqual(result, {
		ok: false,
		code: 'DENIED',
		message: `Nanocoder Desktop will not run the Nanocoder at ${cli} because it is inside this project, and a project must not supply its own agent. Install Nanocoder outside the project, or set NANOCODER_DESKTOP_CLI to a Nanocoder outside it, then open the project again.`,
		retry: false,
	});
});

const resolveCli = (cli: string) =>
	resolveNanocoder({
		env: {NANOCODER_DESKTOP_CLI: cli},
		platform: process.platform,
		untrustedRoots: [],
		readNodeVersion: v22,
	});

test('finds no cli for a path that does not exist', async t => {
	const missing = path.join(tempDir(), 'dist', 'cli.js');
	const result = await resolveCli(missing);
	t.false(result.ok);
	if (!result.ok) t.is(result.code, 'NOT_FOUND');
	t.is(cliFromShim(path.join(tempDir(), 'no-such-shim')), undefined);
});

test('rejects Node.js older than 22', async t => {
	const dir = tempDir();
	const result = await resolveNanocoder({
		env: {
			NANOCODER_DESKTOP_CLI: makePackage(dir),
			NANOCODER_DESKTOP_NODE: makeFile(path.join(dir, 'node')),
		},
		platform: process.platform,
		untrustedRoots: [],
		readNodeVersion: async () => 'v20.11.0',
	});
	t.false(result.ok);
	if (!result.ok) t.is(result.code, 'UNSUPPORTED');
});

test('drops relative PATH entries', t => {
	const absolute = path.resolve('bin');
	t.deepEqual(
		pathDirectories({PATH: ['relative', '', absolute].join(path.delimiter)}),
		[absolute],
	);
});

function makeBundle(version = '1.32.0') {
	const resources = tempDir();
	const cli = makePackage(
		path.join(
			resources,
			'runtime',
			'nanocoder',
			'node_modules',
			'@nanocollective',
			'nanocoder',
		),
		{version},
	);
	const node = makeFile(
		path.join(
			resources,
			'runtime',
			'node',
			process.platform === 'win32' ? 'node.exe' : 'node',
		),
	);
	return {
		resources,
		cli,
		node,
		bundled: bundledRuntimePaths(resources, process.platform),
	};
}

test('REL-02 the bundled runtime lives in one fixed place under the app resources', t => {
	const {resources, cli, node, bundled} = makeBundle();
	t.is(bundled.cliPath, cli);
	t.is(bundled.nodePath, node);
	t.true(bundled.cliPath.startsWith(path.join(resources, 'runtime')));
});

test('REL-02 REL-04 a packaged build runs the bundled Nanocoder and Node, and finds nothing on PATH or in the environment', async t => {
	const {bundled} = makeBundle();
	const result = await resolveNanocoder({
		env: {PATH: ''},
		platform: process.platform,
		untrustedRoots: [tempDir()],
		bundled,
		readNodeVersion: v22,
	});
	t.true(result.ok);
	if (result.ok) {
		t.is(result.runtime.source, 'bundled');
		t.is(result.runtime.cliPath, bundled.cliPath);
		t.is(result.runtime.nodePath, bundled.nodePath);
		t.is(result.runtime.version, '1.32.0');
	}
});

test('REL-02 a packaged build never falls back to a Nanocoder or Node on PATH when its bundle is damaged', async t => {
	const onPath = tempDir();
	makePackage(path.join(onPath, 'lib'));
	makeFile(path.join(onPath, 'bin', 'nanocoder'));
	makeFile(
		path.join(
			onPath,
			'bin',
			process.platform === 'win32' ? 'node.exe' : 'node',
		),
	);
	const resources = tempDir();
	const missingCli = await resolveNanocoder({
		env: {PATH: path.join(onPath, 'bin')},
		platform: process.platform,
		untrustedRoots: [],
		bundled: bundledRuntimePaths(resources, process.platform),
		readNodeVersion: v22,
	});
	t.false(missingCli.ok);
	if (!missingCli.ok) {
		t.is(missingCli.code, 'NOT_FOUND');
		t.regex(missingCli.message, /bundled Nanocoder is missing/);
	}
	const {bundled, node} = makeBundle();
	rmSync(node);
	const missingNode = await resolveNanocoder({
		env: {PATH: path.join(onPath, 'bin')},
		platform: process.platform,
		untrustedRoots: [],
		bundled,
		readNodeVersion: v22,
	});
	t.false(missingNode.ok);
	if (!missingNode.ok) {
		t.is(missingNode.code, 'NOT_FOUND');
		t.regex(missingNode.message, /bundled Node\.js is missing/);
	}
});

test('REL-03 an override below the supported floor is still refused in a packaged build', async t => {
	const {bundled} = makeBundle();
	const old = makePackage(tempDir(), {version: '1.30.0'});
	const result = await resolveNanocoder({
		env: {NANOCODER_DESKTOP_CLI: old},
		platform: process.platform,
		untrustedRoots: [],
		bundled,
		readNodeVersion: v22,
	});
	t.false(result.ok);
	if (!result.ok) t.is(result.code, 'UNSUPPORTED');
});

test('SEC-05 a bundled runtime inside the project folder is refused like any other, and a bundled Node older than 22 is refused', async t => {
	const {resources, bundled} = makeBundle();
	const inside = await resolveNanocoder({
		env: {},
		platform: process.platform,
		untrustedRoots: [resources],
		bundled,
		readNodeVersion: v22,
	});
	t.false(inside.ok);
	if (!inside.ok) t.is(inside.code, 'DENIED');
	const old = await resolveNanocoder({
		env: {},
		platform: process.platform,
		untrustedRoots: [tempDir()],
		bundled,
		readNodeVersion: async () => 'v20.1.0',
	});
	t.false(old.ok);
	if (!old.ok) t.is(old.code, 'UNSUPPORTED');
});

test('REL-01 SEC-05 a missing recent folder does not hide an existing runtime or remove other exclusions', async t => {
	const {resources, bundled} = makeBundle();
	const missing = {recentProject: path.join(tempDir(), 'moved')};
	const lookup = (recentProject: string) =>
		resolveNanocoder({
			env: {},
			platform: process.platform,
			untrustedRoots: [missing, {recentProject}],
			bundled,
			readNodeVersion: v22,
		});
	t.true((await lookup(tempDir())).ok);
	const inside = await lookup(resources);
	t.false(inside.ok);
	if (!inside.ok) t.is(inside.code, 'DENIED');
});

test('SEC-05 invalid recent paths still block runtime discovery', async t => {
	const {bundled} = makeBundle();
	for (const recentProject of [
		'relative',
		path.join(tempDir(), 'invalid\0path'),
	]) {
		const result = await resolveNanocoder({
			env: {},
			platform: process.platform,
			untrustedRoots: [{recentProject}],
			bundled,
			readNodeVersion: v22,
		});
		t.false(result.ok);
		if (!result.ok) t.is(result.code, 'DENIED');
	}
});

test('SEC-05 a missing launch root denies discovery before probing Node', async t => {
	const {bundled} = makeBundle();
	const result = await resolveNanocoder({
		env: {},
		platform: process.platform,
		untrustedRoots: [path.join(tempDir(), 'missing')],
		bundled,
		readNodeVersion: async () => {
			t.fail('must not probe Node');
			return v22();
		},
	});
	t.false(result.ok);
	if (!result.ok) t.is(result.code, 'DENIED');
});
