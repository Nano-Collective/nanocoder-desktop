import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {decodeText} from '@/main/files/encoding';
import {FileService} from '@/main/files/file-service';
import {FILE_LIMITS} from '@/main/files/limits';
import type {ProjectInfo} from '@/shared/ipc';
import type {ReviewMark} from '@/shared/review';

function fixture(t: ExecutionContext, platform?: NodeJS.Platform) {
	const base = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-files-')),
	);
	t.teardown(() => rmSync(base, {recursive: true, force: true}));
	const root = path.join(base, 'project');
	const outside = path.join(base, 'outside');
	mkdirSync(root);
	mkdirSync(outside);
	writeFileSync(path.join(outside, 'secret.txt'), 'secret');
	const project: ProjectInfo = {
		id: 'project',
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'project',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope: 'project',
		createdAt: '',
		lastOpenedAt: '',
	};
	const marks = new Map<string, ReadonlyMap<string, ReviewMark>>();
	const service = new FileService({
		project: id => (id === project.id ? project : undefined),
		marks: (_project, directory) => marks.get(directory) ?? new Map(),
		platform,
	});
	const link = (target: string, name: string, kind: 'file' | 'junction') => {
		try {
			symlinkSync(target, path.join(root, name), kind);
			return true;
		} catch {
			return false;
		}
	};
	return {base, root, outside, project, service, marks, link};
}

const request = (path: string) => ({projectId: 'project', path});

test('FILE-01 a listing is one directory, folders first, then names without regard to case', async t => {
	const f = fixture(t);
	mkdirSync(path.join(f.root, 'src'));
	mkdirSync(path.join(f.root, 'Docs'));
	for (const name of ['b.txt', 'A.txt', 'a2.txt', 'a10.txt', 'readme.md'])
		writeFileSync(path.join(f.root, name), name);
	writeFileSync(path.join(f.root, 'src/inner.ts'), 'x');
	const listing = await f.service.list(request(''));
	t.deepEqual(
		listing.entries.map(entry => entry.name),
		['Docs', 'src', 'A.txt', 'a2.txt', 'a10.txt', 'b.txt', 'readme.md'],
	);
	t.is(listing.notShown, 0);
	t.false(listing.entries.some(entry => entry.name === 'inner.ts'));
	t.is(listing.entries[2].size, 5);
	t.is((await f.service.list(request('src'))).entries[0].name, 'inner.ts');
});

test('FILE-02 the .git folder is neither listed nor browsable', async t => {
	const f = fixture(t);
	mkdirSync(path.join(f.root, '.git'));
	writeFileSync(path.join(f.root, '.git/config'), '[core]');
	writeFileSync(path.join(f.root, 'a.txt'), 'a');
	t.deepEqual(
		(await f.service.list(request(''))).entries.map(entry => entry.name),
		['a.txt'],
	);
	await t.throwsAsync(f.service.list(request('.git')), {code: 'DENIED'});
	await t.throwsAsync(f.service.preview(request('.git/config')), {
		code: 'DENIED',
	});
	await t.throwsAsync(f.service.list(request('.GIT')), {code: 'DENIED'});
});

test('FILE-01 SEC-04 a huge directory lists the limit and counts the rest', async t => {
	const f = fixture(t);
	const many = path.join(f.root, 'many');
	mkdirSync(many);
	for (let index = 0; index < 2_500; index++)
		writeFileSync(
			path.join(many, `file-${String(index).padStart(5, '0')}`),
			'',
		);
	const listing = await f.service.list(request('many'));
	t.is(listing.entries.length, FILE_LIMITS.listEntries);
	t.is(listing.notShown, 500);
	t.false(listing.incomplete);
	t.is(listing.entries[0].name, 'file-00000');
});

test('PERF-05 a 20,000-entry directory lists within the budget', async t => {
	const f = fixture(t);
	const many = path.join(f.root, 'twenty-thousand');
	mkdirSync(many);
	for (let index = 0; index < 20_000; index++)
		writeFileSync(path.join(many, `f${index}`), '');
	const started = performance.now();
	const listing = await f.service.list(request('twenty-thousand'));
	const elapsed = performance.now() - started;
	t.is(listing.entries.length, FILE_LIMITS.listEntries);
	t.is(listing.notShown, 18_000);
	t.log(`listed 20,000 entries in ${Math.round(elapsed)} ms`);
	t.true(elapsed < 1_500, `took ${elapsed} ms`);
});

test('FILE-10 a link outside the project is listed as outside and never followed', async t => {
	const f = fixture(t);
	if (
		!f.link(f.outside, 'escape', 'junction') ||
		!f.link(path.join(f.outside, 'secret.txt'), 'escape.txt', 'file')
	) {
		t.pass('this account cannot create links');
		return;
	}
	mkdirSync(path.join(f.root, 'real'));
	writeFileSync(path.join(f.root, 'real/a.txt'), 'a');
	f.link(path.join(f.root, 'real'), 'inner-link', 'junction');
	const entries = (await f.service.list(request(''))).entries;
	const byName = new Map(entries.map(entry => [entry.name, entry]));
	t.is(byName.get('escape')?.link, 'outside');
	t.is(byName.get('escape')?.kind, 'other');
	t.is(byName.get('escape.txt')?.link, 'outside');
	t.is(byName.get('inner-link')?.link, 'inside');
	t.is(byName.get('inner-link')?.kind, 'directory');
	await t.throwsAsync(f.service.list(request('escape')), {
		code: 'OUTSIDE_ROOT',
	});
	const preview = await f.service.preview(request('escape.txt'));
	t.is(preview.kind, 'metadata');
	if (preview.kind === 'metadata') t.is(preview.reason, 'outside-project');
	t.false(JSON.stringify(preview).includes('secret'));
});

test('SEC-03 traversal and absolute requests are refused before any listing', async t => {
	const f = fixture(t);
	for (const bad of ['..', '../outside', '/etc', 'a/../..', 'a\u0000'])
		await t.throwsAsync(f.service.list(request(bad)), undefined, bad);
	await t.throwsAsync(f.service.preview(request('../outside/secret.txt')), {
		code: 'VALIDATION',
	});
});

test('SEC-03 SEC-17 an untrusted, missing or moved project is never browsed', async t => {
	const f = fixture(t);
	await t.throwsAsync(f.service.list({projectId: 'other', path: ''}), {
		code: 'NOT_FOUND',
	});
	f.project.trusted = false;
	await t.throwsAsync(f.service.list(request('')), {code: 'DENIED'});
	f.project.trusted = true;
	f.project.availability = 'missing';
	await t.throwsAsync(f.service.list(request('')), {code: 'DENIED'});
	f.project.availability = 'available';
	f.project.sessionCwd = path.join(f.root, 'sub');
	await t.throwsAsync(f.service.list(request('')), {code: 'DENIED'});
	f.project.sessionCwd = f.root;
	f.project.canonicalRoot = path.join(f.base, 'gone');
	f.project.sessionCwd = f.project.canonicalRoot;
	await t.throwsAsync(f.service.list(request('')), {code: 'DENIED'});
});

test('FILE-03 Git marks decorate matching entries and ignored ones are marked ignored', async t => {
	const f = fixture(t);
	writeFileSync(path.join(f.root, 'changed.ts'), '1');
	writeFileSync(path.join(f.root, 'skip.log'), '1');
	writeFileSync(path.join(f.root, 'plain.ts'), '1');
	f.marks.set(
		'',
		new Map<string, ReviewMark>([
			['changed.ts', 'modified'],
			['skip.log', 'ignored'],
		]),
	);
	const byName = new Map(
		(await f.service.list(request(''))).entries.map(entry => [
			entry.name,
			entry,
		]),
	);
	t.is(byName.get('changed.ts')?.mark, 'modified');
	t.false(byName.get('changed.ts')?.ignored);
	t.true(byName.get('skip.log')?.ignored);
	t.is(byName.get('plain.ts')?.mark, null);
});

test('FILE-04 text previews carry content, encoding and a highlight flag', async t => {
	const f = fixture(t);
	writeFileSync(path.join(f.root, 'a.ts'), 'export const a = 1;\n');
	const preview = await f.service.preview(request('a.ts'));
	t.is(preview.kind, 'text');
	if (preview.kind === 'text') {
		t.is(preview.text, 'export const a = 1;\n');
		t.is(preview.encoding, 'utf-8');
		t.true(preview.highlight);
		t.is(preview.size, 20);
	}
	writeFileSync(
		path.join(f.root, 'big.txt'),
		'x'.repeat(FILE_LIMITS.highlightBytes + 1),
	);
	const big = await f.service.preview(request('big.txt'));
	t.is(big.kind, 'text');
	if (big.kind === 'text') t.false(big.highlight);
});

test('FILE-04 PERF-06 oversized, binary and non-files give metadata and never their content', async t => {
	const f = fixture(t);
	writeFileSync(
		path.join(f.root, 'huge.txt'),
		'x'.repeat(FILE_LIMITS.previewBytes + 1),
	);
	writeFileSync(path.join(f.root, 'blob.bin'), Buffer.from([1, 2, 0, 3, 4]));
	mkdirSync(path.join(f.root, 'folder'));
	for (const [name, reason] of [
		['huge.txt', 'too-large'],
		['blob.bin', 'binary'],
		['folder', 'not-a-file'],
	] as const) {
		const preview = await f.service.preview(request(name));
		t.is(preview.kind, 'metadata', name);
		if (preview.kind === 'metadata') {
			t.is(preview.reason, reason, name);
			t.false('text' in preview, name);
		}
	}
	const exact = path.join(f.root, 'exact.txt');
	writeFileSync(exact, 'y'.repeat(FILE_LIMITS.previewBytes));
	const started = performance.now();
	const preview = await f.service.preview(request('exact.txt'));
	t.is(preview.kind, 'text');
	t.log(`previewed 1 MiB in ${Math.round(performance.now() - started)} ms`);
	t.true(performance.now() - started < 1_000);
});

test('FILE-04 a file that is not UTF-8 is labelled and left unchanged', async t => {
	const f = fixture(t);
	const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
	writeFileSync(path.join(f.root, 'latin1.txt'), latin1);
	const preview = await f.service.preview(request('latin1.txt'));
	t.is(preview.kind, 'metadata');
	if (preview.kind === 'metadata') {
		t.is(preview.reason, 'unsupported-encoding');
		t.regex(preview.detail, /Latin-1/);
	}
});

test('FILE-04 a missing file is NOT_FOUND', async t => {
	const f = fixture(t);
	await t.throwsAsync(f.service.preview(request('nope.txt')), {
		code: 'NOT_FOUND',
	});
});

test('FILE-04 decodeText recognises UTF-8, byte order marks and UTF-16 in both orders', t => {
	const text = (bytes: number[]) => decodeText(Buffer.from(bytes));
	t.deepEqual(text([0x68, 0x69]), {
		kind: 'text',
		text: 'hi',
		encoding: 'utf-8',
	});
	t.deepEqual(text([0xef, 0xbb, 0xbf, 0x68]), {
		kind: 'text',
		text: 'h',
		encoding: 'utf-8-bom',
	});
	t.deepEqual(text([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]), {
		kind: 'text',
		text: 'hi',
		encoding: 'utf-16le',
	});
	t.deepEqual(text([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]), {
		kind: 'text',
		text: 'hi',
		encoding: 'utf-16be',
	});
	t.is(text([0xff, 0xfe, 0x68]).kind, 'unsupported');
	t.is(text([0xfe, 0xff, 0x00]).kind, 'unsupported');
	t.is(text([0xff, 0xfe, 0x00, 0xd8]).kind, 'unsupported');
	t.is(text([0xef, 0xbb, 0xbf, 0xc3]).kind, 'unsupported');
	t.is(text([0x00]).kind, 'binary');
	t.is(text([0x61, 0x00, 0x62]).kind, 'binary');
	t.is(text([0xc3]).kind, 'unsupported');
	t.deepEqual(text([]), {kind: 'text', text: '', encoding: 'utf-8'});
});

test('FILE-01 a file is not a folder, and a broken link is listed as unreadable', async t => {
	const f = fixture(t);
	writeFileSync(path.join(f.root, 'plain.txt'), 'x');
	await t.throwsAsync(f.service.list(request('plain.txt')), {
		code: 'VALIDATION',
	});
	await t.throwsAsync(f.service.list(request('missing')), {code: 'NOT_FOUND'});
	try {
		symlinkSync(
			path.join(f.root, 'does-not-exist'),
			path.join(f.root, 'dangling'),
			'file',
		);
	} catch {
		t.pass('this account cannot create links');
		return;
	}
	const entries = (await f.service.list(request(''))).entries;
	t.true(entries.find(entry => entry.name === 'dangling')?.unreadable);
});

test('FILE-01 FILE-04 a name Windows cannot open is listed as unreadable and says why when opened', async t => {
	if (process.platform !== 'win32') {
		t.pass('only Windows refuses these names');
		return;
	}
	const f = fixture(t);
	// Only a \\?\ path can create them, and only one can remove them.
	const extended = (name: string) => `\\\\?\\${path.join(f.root, name)}`;
	const names = ['CON', 'aux.txt', 'dot.'];
	writeFileSync(path.join(f.root, 'plain.txt'), 'x');
	try {
		for (const name of names) writeFileSync(extended(name), 'x');
		mkdirSync(extended('prn'));
		const entries = (await f.service.list(request(''))).entries;
		for (const name of [...names, 'prn'])
			t.true(entries.find(entry => entry.name === name)?.unreadable, name);
		t.false(entries.find(entry => entry.name === 'plain.txt')?.unreadable);
		await t.throwsAsync(f.service.preview(request('CON')), {
			code: 'VALIDATION',
			message: 'Windows cannot open a file or folder with this name',
		});
	} finally {
		for (const name of [...names, 'prn'])
			rmSync(extended(name), {recursive: true, force: true});
	}
});

test('FILE-01 FILE-04 the Windows name rules flag and refuse the same names on every platform', async t => {
	if (process.platform === 'win32') {
		t.pass(
			'a Windows folder cannot hold these names; the test above covers it',
		);
		return;
	}
	const f = fixture(t, 'win32');
	const names = ['CON', 'aux.txt', 'dot.'];
	writeFileSync(path.join(f.root, 'plain.txt'), 'x');
	for (const name of names) writeFileSync(path.join(f.root, name), 'x');
	mkdirSync(path.join(f.root, 'prn'));
	const entries = (await f.service.list(request(''))).entries;
	for (const name of [...names, 'prn'])
		t.true(entries.find(entry => entry.name === name)?.unreadable, name);
	t.false(entries.find(entry => entry.name === 'plain.txt')?.unreadable);
	await t.throwsAsync(f.service.preview(request('CON')), {
		code: 'VALIDATION',
		message: 'Windows cannot open a file or folder with this name',
	});
	// Without the Windows rules the same names are ordinary entries.
	const own = new FileService({
		project: id => (id === f.project.id ? f.project : undefined),
	});
	const plain = (await own.list(request(''))).entries;
	t.is(plain.length, entries.length);
	t.false(plain.some(entry => entry.unreadable));
});

test('FILE-04 SEC-04 a folder or file the account may not read is refused with its own message', async t => {
	if (process.platform === 'win32' || process.getuid?.() === 0) {
		t.pass('permission bits do not apply here');
		return;
	}
	const f = fixture(t);
	const {chmodSync} = await import('node:fs');
	mkdirSync(path.join(f.root, 'locked'));
	writeFileSync(path.join(f.root, 'locked/a.txt'), 'x');
	writeFileSync(path.join(f.root, 'secret.txt'), 'shh');
	chmodSync(path.join(f.root, 'locked'), 0o000);
	chmodSync(path.join(f.root, 'secret.txt'), 0o000);
	t.teardown(() => {
		chmodSync(path.join(f.root, 'locked'), 0o755);
		chmodSync(path.join(f.root, 'secret.txt'), 0o644);
	});
	await t.throwsAsync(f.service.list(request('locked')), {code: 'DENIED'});
	const preview = await f.service.preview(request('secret.txt'));
	t.is(preview.kind, 'metadata');
	if (preview.kind === 'metadata') t.is(preview.reason, 'unreadable');
	t.false(JSON.stringify(preview).includes('shh'));
});

test('FILE-01 SEC-03 search matches paths case-insensitively, skips .git and outside links, and never searches file contents', async t => {
	const f = fixture(t);
	mkdirSync(path.join(f.root, 'src', 'Nested'), {recursive: true});
	mkdirSync(path.join(f.root, '.git'), {recursive: true});
	mkdirSync(path.join(f.root, 'node_modules', 'pkg'), {recursive: true});
	writeFileSync(path.join(f.root, 'README.md'), 'needle-only-in-contents');
	writeFileSync(path.join(f.root, 'src', 'App.tsx'), 'export {}');
	writeFileSync(path.join(f.root, 'src', 'Nested', 'app-shell.tsx'), 'x');
	writeFileSync(path.join(f.root, '.git', 'app-config'), '[core]');
	writeFileSync(
		path.join(f.root, 'node_modules', 'pkg', 'app-dep.js'),
		'export {}',
	);
	const hasLinks =
		f.link(f.outside, 'escape-dir', 'junction') &&
		f.link(path.join(f.outside, 'secret.txt'), 'escape-app.txt', 'file') &&
		f.link(path.join(f.root, 'node_modules', 'pkg'), 'pkg-alias', 'junction') &&
		f.link(path.join(f.root, 'src'), 'src/loop', 'junction');

	const found = await f.service.search({projectId: 'project', query: 'APP'});
	t.deepEqual(found.reasons, []);
	t.deepEqual(
		found.entries.map(entry => entry.path),
		['src/App.tsx', 'src/Nested/app-shell.tsx'],
	);
	if (hasLinks) {
		const outside = await f.service.search({
			projectId: 'project',
			query: 'secret',
		});
		t.deepEqual(outside.entries, []);
	}
	// An in-project directory symlink sorting before its real folder never hides the real canonical path.
	mkdirSync(path.join(f.root, 'z-real'), {recursive: true});
	writeFileSync(path.join(f.root, 'z-real', 'target.ts'), 'export {};');
	if (f.link(path.join(f.root, 'z-real'), 'a-alias', 'junction')) {
		const byReal = await f.service.search({
			projectId: 'project',
			query: 'z-real/target',
		});
		t.deepEqual(
			byReal.entries.map(entry => entry.path),
			['z-real/target.ts'],
		);
	}
	const byContent = await f.service.search({
		projectId: 'project',
		query: 'needle-only-in-contents',
	});
	t.deepEqual(byContent.entries, []);

	// Untrusted project and oversized/NUL queries are refused.
	await t.throwsAsync(
		f.service.search({
			projectId: 'project',
			query: 'a'.repeat(FILE_LIMITS.searchQueryChars + 1),
		}),
		{code: 'LIMIT'},
	);
	await t.throwsAsync(
		f.service.search({projectId: 'project', query: 'a\u0000b'}),
		{code: 'VALIDATION'},
	);
	f.project.trusted = false;
	await t.throwsAsync(f.service.search({projectId: 'project', query: 'app'}), {
		code: 'DENIED',
	});
});

test('FILE-01 SEC-03 path-based directory enumeration keeps Cmd/Ctrl+P results contained and bounded', async t => {
	for (const platform of ['darwin', 'win32'] as const) {
		const f = fixture(t, platform);
		mkdirSync(path.join(f.root, 'src'));
		writeFileSync(path.join(f.root, 'src', 'app.ts'), '');
		writeFileSync(path.join(f.root, 'src', 'app.test.ts'), '');
		writeFileSync(path.join(f.outside, 'outside-app.ts'), '');
		const hasOutsideLink = f.link(f.outside, 'escape-dir', 'junction');
		const service = new FileService({
			project: id => (id === f.project.id ? f.project : undefined),
			platform,
			searchLimits: {results: 1},
		});
		const result = await service.search({projectId: 'project', query: 'app'});
		t.is(result.entries.length, 1);
		t.true(result.reasons.includes('result-limit'));
		t.true(result.entries.every(entry => entry.path.startsWith('src/')));
		if (hasOutsideLink) {
			const outside = await service.search({
				projectId: 'project',
				query: 'outside-app',
			});
			t.deepEqual(outside.entries, []);
		}
	}
});

test('FILE-01 SEC-04 search reports truncation honestly for result, directory, entry, depth and time caps', async t => {
	const f = fixture(t);
	mkdirSync(path.join(f.root, 'a', 'b', 'c'), {recursive: true});
	writeFileSync(path.join(f.root, 'f1.ts'), '');
	writeFileSync(path.join(f.root, 'f2.ts'), '');
	writeFileSync(path.join(f.root, 'f3.ts'), '');
	writeFileSync(path.join(f.root, 'a', 'b', 'c', 'deep.ts'), '');

	const limitedResults = new FileService({
		project: id => (id === f.project.id ? f.project : undefined),
		searchLimits: {results: 2},
	});
	const resLimit = await limitedResults.search({
		projectId: 'project',
		query: 'f',
	});
	t.is(resLimit.entries.length, 2);
	t.true(resLimit.reasons.includes('result-limit'));

	const limitedDir = new FileService({
		project: id => (id === f.project.id ? f.project : undefined),
		searchLimits: {directoryEntries: 2},
	});
	const dirCap = await limitedDir.search({
		projectId: 'project',
		query: 'deep',
	});
	t.true(dirCap.reasons.includes('directory-cap'));

	const limitedVisitedDirs = new FileService({
		project: id => (id === f.project.id ? f.project : undefined),
		searchLimits: {visitedDirectories: 1},
	});
	const visitedDirCap = await limitedVisitedDirs.search({
		projectId: 'project',
		query: 'deep',
	});
	t.deepEqual(visitedDirCap.entries, []);
	t.true(visitedDirCap.reasons.includes('directory-cap'));

	// A shallow symlink pointing to a directory beyond maxDepth cannot bypass the depth cap.
	if (f.link(path.join(f.root, 'a', 'b', 'c'), 'short-to-deep', 'junction')) {
		const shallowLinkDepth = new FileService({
			project: id => (id === f.project.id ? f.project : undefined),
			searchLimits: {maxDepth: 2},
		});
		const deepViaLink = await shallowLinkDepth.search({
			projectId: 'project',
			query: 'deep',
		});
		t.deepEqual(deepViaLink.entries, []);
		t.true(deepViaLink.reasons.includes('depth-limit'));
	}

	const limitedDepth = new FileService({
		project: id => (id === f.project.id ? f.project : undefined),
		searchLimits: {maxDepth: 1},
	});
	const depthCap = await limitedDepth.search({
		projectId: 'project',
		query: 'deep',
	});
	t.deepEqual(depthCap.entries, []);
	t.true(depthCap.reasons.includes('depth-limit'));

	// Entry cap counts entries yielded by the iterator and preserves matches buffered before the cap.
	const entryFixture = fixture(t);
	writeFileSync(path.join(entryFixture.root, 'match-1.ts'), '');
	writeFileSync(path.join(entryFixture.root, 'match-2.ts'), '');
	writeFileSync(path.join(entryFixture.root, 'match-3.ts'), '');
	const limitedEntries = new FileService({
		project: id =>
			id === entryFixture.project.id ? entryFixture.project : undefined,
		searchLimits: {visitedEntries: 2},
	});
	const entryCap = await limitedEntries.search({
		projectId: 'project',
		query: 'match',
	});
	t.true(entryCap.reasons.includes('entry-limit'));
	t.is(entryCap.entries.length, 2);

	let ticks = 0;
	const limitedTime = new FileService({
		project: id => (id === f.project.id ? f.project : undefined),
		now: () => (ticks++ === 0 ? 0 : 10_000),
		searchLimits: {milliseconds: 5},
	});
	const timeCap = await limitedTime.search({projectId: 'project', query: ''});
	t.true(timeCap.reasons.includes('time-limit'));
});

const PNG = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

test('FILE-12 a raster image is previewed by its bytes, not its name', async t => {
	const f = fixture(t);
	writeFileSync(path.join(f.root, 'icon.png'), PNG);
	writeFileSync(path.join(f.root, 'renamed.gif'), PNG);
	writeFileSync(path.join(f.root, 'fake.png'), Buffer.from([1, 0, 2]));
	const icon = await f.service.preview(request('icon.png'));
	t.is(icon.kind, 'image');
	if (icon.kind === 'image') {
		t.is(icon.mime, 'image/png');
		t.deepEqual(Buffer.from(icon.data, 'base64'), PNG);
	}
	const renamed = await f.service.preview(request('renamed.gif'));
	t.is(renamed.kind === 'image' && renamed.mime, 'image/png');
	const fake = await f.service.preview(request('fake.png'));
	t.is(fake.kind === 'metadata' && fake.reason, 'binary');
});

test('FILE-12 an image over its own limit gives metadata only', async t => {
	const f = fixture(t);
	const big = Buffer.alloc(FILE_LIMITS.imagePreviewBytes + 1);
	PNG.copy(big);
	writeFileSync(path.join(f.root, 'big.png'), big);
	const preview = await f.service.preview(request('big.png'));
	t.is(preview.kind === 'metadata' && preview.reason, 'too-large');
	t.false('data' in preview);
});

const save = (
	file: string,
	text: string,
	expected: {size: number; modified: number; version?: string},
) => ({
	projectId: 'project',
	path: file,
	text,
	expected: {...expected, version: expected.version ?? 'a'.repeat(64)},
});

test('FILE-13 a save writes the text in the encoding it was read with', async t => {
	const f = fixture(t);
	const bom = path.join(f.root, 'bom.txt');
	writeFileSync(bom, Buffer.from([0xef, 0xbb, 0xbf, 0x61]));
	const read = await f.service.preview(request('bom.txt'));
	const saved = await f.service.save(save('bom.txt', 'héllo\n', read));
	t.deepEqual(
		readFileSync(bom),
		Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('héllo\n')]),
	);
	t.is(saved.kind === 'text' && saved.text, 'héllo\n');
	const wide = path.join(f.root, 'wide.txt');
	writeFileSync(wide, Buffer.from([0xfe, 0xff, 0, 0x61]));
	const wideRead = await f.service.preview(request('wide.txt'));
	await f.service.save(save('wide.txt', 'ab', wideRead));
	t.deepEqual(readFileSync(wide), Buffer.from([0xfe, 0xff, 0, 0x61, 0, 0x62]));
});

test('FILE-13 edits that cannot round-trip as text never replace the original', async t => {
	const f = fixture(t);
	const file = path.join(f.root, 'file.txt');
	writeFileSync(file, 'original');
	const read = await f.service.preview(request('file.txt'));
	for (const text of ['invalid \ud800', 'binary \0']) {
		await t.throwsAsync(f.service.save(save('file.txt', text, read)));
		t.is(readFileSync(file, 'utf8'), 'original');
	}
});

test('FILE-13 a save over a file changed on disk is refused and changes nothing', async t => {
	const f = fixture(t);
	const file = path.join(f.root, 'a.ts');
	writeFileSync(file, 'one\n');
	const read = await f.service.preview(request('a.ts'));
	writeFileSync(file, 'two, longer\n');
	const error = await t.throwsAsync(
		f.service.save(save('a.ts', 'mine\n', read)),
	);
	t.regex(error?.message ?? '', /changed on disk/);
	t.is(readFileSync(file, 'utf8'), 'two, longer\n');
});

test('FILE-13 an external edit with identical length and timestamp cannot be overwritten', async t => {
	const f = fixture(t);
	const file = path.join(f.root, 'a.ts');
	const time = new Date('2026-05-01T00:00:00Z');
	writeFileSync(file, 'old');
	utimesSync(file, time, time);
	const read = await f.service.preview(request('a.ts'));
	writeFileSync(file, 'new');
	utimesSync(file, time, time);
	t.is(statSync(file).mtimeMs, read.modified);
	await t.throwsAsync(f.service.save(save('a.ts', 'mine', read)), {
		code: 'DENIED',
	});
	t.is(readFileSync(file, 'utf8'), 'new');
});

test('FILE-13 only one simultaneous save from the same version can win', async t => {
	const f = fixture(t);
	const file = path.join(f.root, 'a.ts');
	writeFileSync(file, 'old');
	const read = await f.service.preview(request('a.ts'));
	const results = await Promise.allSettled(
		['new A', 'new B'].map(text => f.service.save(save('a.ts', text, read))),
	);
	t.is(results.filter(r => r.status === 'fulfilled').length, 1);
	t.regex(readFileSync(file, 'utf8'), /^new [AB]$/);
});

for (const fault of [
	'short write',
	'disk full',
	'changed during save',
] as const)
	test(`FILE-13 safe replacement protects the destination on failure (${fault})`, async t => {
		const f = fixture(t);
		const file = path.join(f.root, 'a.ts');
		writeFileSync(file, 'original');
		const service = new FileService({
			project: () => f.project,
			write: async (handle, bytes) => {
				if (fault === 'changed during save') {
					await handle.writeFile(bytes);
					writeFileSync(file, 'external');
				} else {
					await handle.writeFile(bytes.subarray(0, 1));
					if (fault === 'disk full') throw new Error('disk full');
				}
			},
		});
		const read = await service.preview(request('a.ts'));
		await t.throwsAsync(service.save(save('a.ts', 'mine', read)));
		t.is(
			readFileSync(file, 'utf8'),
			fault === 'changed during save' ? 'external' : 'original',
		);
		t.deepEqual(readdirSync(f.root), ['a.ts']);
	});

test('FILE-13 durable replacement preserves executable permissions and the selected link', async t => {
	if (process.platform === 'win32') return t.pass();
	const f = fixture(t);
	const file = path.join(f.root, 'a.sh');
	writeFileSync(file, 'old');
	chmodSync(file, 0o751);
	t.true(f.link(file, 'alias.sh', 'file'));
	const read = await f.service.preview(request('alias.sh'));
	await f.service.save(save('alias.sh', 'new', read));
	t.is(readFileSync(file, 'utf8'), 'new');
	t.is(statSync(file).mode & 0o777, 0o751);
	t.is(realpathSync(path.join(f.root, 'alias.sh')), file);
});

test('FILE-13 SEC-03 a save never writes outside the project, into .git, or a file it cannot preview as text', async t => {
	const f = fixture(t);
	const any = {size: 6, modified: 0};
	mkdirSync(path.join(f.root, '.git'));
	writeFileSync(path.join(f.root, '.git', 'config'), 'x');
	writeFileSync(path.join(f.root, 'blob.bin'), Buffer.from([1, 0, 2]));
	await t.throwsAsync(f.service.save(save('../outside/secret.txt', 'x', any)));
	await t.throwsAsync(f.service.save(save('.git/config', 'x', any)));
	if (f.link(path.join(f.outside, 'secret.txt'), 'out.txt', 'file'))
		await t.throwsAsync(f.service.save(save('out.txt', 'x', any)));
	const blob = await f.service.preview(request('blob.bin'));
	await t.throwsAsync(f.service.save(save('blob.bin', 'x', blob)));
	t.is(readFileSync(path.join(f.outside, 'secret.txt'), 'utf8'), 'secret');
	t.deepEqual(
		readFileSync(path.join(f.root, 'blob.bin')),
		Buffer.from([1, 0, 2]),
	);
});

test('FILE-01 same-name matches favour the root and ordinary folders before hidden folders', async t => {
	const f = fixture(t);
	for (const dir of ['', 'docs', '.cache', '.qa', 'docs/guide']) {
		mkdirSync(path.join(f.root, dir), {recursive: true});
		writeFileSync(path.join(f.root, dir, 'README.md'), 'fixture');
	}
	for (const query of ['README', 'readme.md']) {
		const {entries} = await f.service.search({projectId: 'project', query});
		t.deepEqual(
			entries.map(entry => entry.path),
			[
				'README.md',
				'docs/README.md',
				'docs/guide/README.md',
				'.cache/README.md',
				'.qa/README.md',
			],
		);
	}
});
