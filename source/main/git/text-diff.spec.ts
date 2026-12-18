import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {unifiedDiff} from '@/main/git/text-diff';
import {parseDiff} from '@/renderer/diff-parse';

test('GIT-09 unifiedDiff compares two in-memory strings with Git-compatible headers and counts', t => {
	const result = unifiedDiff(
		'notes.txt',
		'one\ntwo\nthree\n',
		'one\nTWO\nthree\nfour\n',
	);
	t.is(result.kind, 'text');
	if (result.kind !== 'text') return;
	t.is(result.added, 2);
	t.is(result.removed, 1);
	t.true(result.diff.startsWith('diff --git a/notes.txt b/notes.txt\n'));
	t.true(result.diff.includes('\n--- a/notes.txt\n+++ b/notes.txt\n'));
	const rows = parseDiff(result.diff);
	t.deepEqual(
		rows.filter(r => r.kind === 'remove').map(r => [r.oldLine, r.text]),
		[[2, 'two']],
	);
	t.deepEqual(
		rows.filter(r => r.kind === 'add').map(r => [r.newLine, r.text]),
		[
			[2, 'TWO'],
			[4, 'four'],
		],
	);
});

test('GIT-09 unifiedDiff handles created, deleted, identical and empty files', t => {
	const created = unifiedDiff('fresh.txt', null, 'hello\nworld\n');
	t.like(created, {kind: 'text', added: 2, removed: 0});
	if (created.kind === 'text') {
		t.true(created.diff.includes('--- /dev/null\n+++ b/fresh.txt\n'));
		t.true(created.diff.includes('+hello\n+world\n'));
	}

	const deleted = unifiedDiff('gone.txt', 'old\n', null);
	t.like(deleted, {kind: 'text', added: 0, removed: 1});
	if (deleted.kind === 'text') {
		t.true(deleted.diff.includes('--- a/gone.txt\n+++ /dev/null\n'));
		t.true(deleted.diff.includes('-old\n'));
	}

	t.like(unifiedDiff('same.txt', 'same\n', 'same\n'), {kind: 'none'});
	t.like(unifiedDiff('both-null.txt', null, null), {kind: 'none'});
	t.like(unifiedDiff('empty-created.txt', null, ''), {kind: 'none'});
	t.like(unifiedDiff('empty-deleted.txt', '', null), {kind: 'none'});
});

test('GIT-09 unifiedDiff handles missing trailing newlines and separate hunks', t => {
	const noEol = unifiedDiff('eol.txt', 'first\nsecond', 'first\nsecond\n');
	t.is(noEol.kind, 'text');
	if (noEol.kind === 'text') {
		t.true(
			noEol.diff.includes('-second\n\\ No newline at end of file\n+second\n'),
		);
		t.is(noEol.added, 1);
		t.is(noEol.removed, 1);
	}

	const base =
		Array.from({length: 20}, (_, i) => `line ${i + 1}`).join('\n') + '\n';
	const edited = base
		.replace('line 2\n', 'LINE TWO\n')
		.replace('line 19\n', 'LINE NINETEEN\n');
	const multi = unifiedDiff('multi.txt', base, edited);
	t.is(multi.kind, 'text');
	if (multi.kind !== 'text') return;
	const hunks = multi.diff.split('\n').filter(l => l.startsWith('@@ '));
	t.is(hunks.length, 2);
	t.is(multi.added, 2);
	t.is(multi.removed, 2);
});

test('GIT-09 unifiedDiff enforces binary, input size and diff output size limits', t => {
	t.like(unifiedDiff('bin.dat', 'a\u0000b', 'a'), {kind: 'binary'});
	t.like(unifiedDiff('bin.dat', 'a', 'a\u0000b'), {kind: 'binary'});
	t.like(unifiedDiff('big.txt', 'a'.repeat(1_048_577), 'b'), {
		kind: 'too-large',
	});
	t.like(unifiedDiff('big.txt', 'a', 'b'.repeat(1_048_577)), {
		kind: 'too-large',
	});
	t.like(unifiedDiff('cap.txt', 'a\n', 'b\n'.repeat(100), 50), {
		kind: 'too-large',
	});
});

test('GIT-09 unifiedDiff matches git diff line numbers on real edits', t => {
	const dir = mkdtempSync(path.join(tmpdir(), 'nd-diff-'));
	t.teardown(() => rmSync(dir, {recursive: true, force: true}));
	const before = 'alpha\nbeta\ngamma\ndelta\nepsilon\nzeta\neta\ntheta\n';
	const after = 'alpha\nBETA\ngamma\ndelta\nepsilon\nzeta\neta\ntheta\niota\n';
	const aFile = path.join(dir, 'a.txt');
	const bFile = path.join(dir, 'b.txt');
	writeFileSync(aFile, before);
	writeFileSync(bFile, after);
	let gitRaw = '';
	try {
		execFileSync(
			'git',
			['diff', '--no-index', '--no-color', '--', aFile, bFile],
			{
				encoding: 'utf8',
			},
		);
	} catch (error) {
		gitRaw = (error as {stdout?: string}).stdout ?? '';
	}
	const ours = unifiedDiff('file.txt', before, after);
	t.is(ours.kind, 'text');
	if (ours.kind !== 'text') return;
	const stripHeaders = (raw: string) =>
		parseDiff(raw)
			.filter(r => r.kind !== 'file')
			.map(r => ({
				kind: r.kind,
				text: r.text,
				oldLine: r.oldLine,
				newLine: r.newLine,
			}));
	t.deepEqual(stripHeaders(ours.diff), stripHeaders(gitRaw));
});
