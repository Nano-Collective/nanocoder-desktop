import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {licenceProblems, verifyShippedNotices} from './notices.mjs';

const temps = [];
test.after.always(() => {
	for (const dir of temps) rmSync(dir, {recursive: true, force: true});
});
const tempDir = () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'nd-notices-'));
	temps.push(dir);
	return dir;
};

function pkg(root, name, version, fields = {}, files = {}) {
	const dir = path.join(root, 'node_modules', ...name.split('/'));
	mkdirSync(dir, {recursive: true});
	writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({name, version, ...fields}),
	);
	for (const [file, text] of Object.entries(files))
		writeFileSync(path.join(dir, file), text);
	return dir;
}

test('REL-06 a package with no licence, a licence outside the policy or a copyleft licence is a problem unless excepted, and an exception that is no longer needed is reported', t => {
	const policy = {allowed: ['MIT'], exceptions: {'cfonts@3.3.1': 'reviewed'}};
	const make = (name, version, license) => ({
		name,
		version,
		license,
		files: [],
	});
	t.deepEqual(
		licenceProblems(
			[
				make('ok', '1.0.0', 'MIT'),
				make('none', '1.0.0', undefined),
				make('odd', '1.0.0', 'WTFPL'),
				make('cfonts', '3.3.1', 'GPL-3.0-or-later'),
			],
			policy,
		),
		[
			'none@1.0.0 declares no licence',
			'odd@1.0.0 has a licence outside the policy: WTFPL',
		],
	);
	t.deepEqual(licenceProblems([make('ok', '1.0.0', 'MIT')], policy), [
		'The exception for cfonts@3.3.1 is no longer needed',
	]);
});

function shipped(options = {}) {
	const resources = tempDir();
	const nodeModules = path.join(resources, 'runtime', 'nanocoder');
	const nanocoder = pkg(
		nodeModules,
		'@nanocollective/nanocoder',
		'1.32.0',
		{license: 'MIT'},
		{'LICENSE.md': 'Copyright (c) 2025 Nano Collective\nMIT'},
	);
	pkg(nodeModules, 'dep', '1.0.0', {license: 'MIT'}, {LICENSE: 'Dep text'});
	mkdirSync(path.join(resources, 'runtime', 'node'), {recursive: true});
	writeFileSync(
		path.join(resources, 'runtime', 'node', 'LICENSE'),
		'Node licence',
	);
	writeFileSync(
		path.join(resources, 'THIRD-PARTY-NOTICES.txt'),
		'Desktop notices',
	);
	writeFileSync(path.join(resources, 'LICENSES.chromium.html'), '<html>');
	const listed = options.listed ?? [
		'@nanocollective/nanocoder 1.32.0',
		'dep 1.0.0',
	];
	writeFileSync(
		path.join(resources, 'runtime', 'THIRD-PARTY-NOTICES.txt'),
		`${listed.map(line => `\n${line}\n`).join('')}\nCopyright (c) 2025 Nano Collective\nMIT\n`,
	);
	return {resources, nanocoder};
}

test('REL-06 a shipped app with every notice in place has no problems', t => {
	t.deepEqual(verifyShippedNotices(shipped().resources), []);
});
