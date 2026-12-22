import {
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
import {differsFromSnapshot, readFileSnapshot} from '@/main/git/turn-snapshots';
import type {ProjectInfo} from '@/shared/ipc';

function fixture(t: {teardown(fn: () => void): void}) {
	const base = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-snap-')),
	);
	const root = path.join(base, 'repo');
	mkdirSync(root, {recursive: true});
	t.teardown(() =>
		rmSync(base, {recursive: true, force: true, maxRetries: 10}),
	);
	const project: ProjectInfo = {
		id: 'p',
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'repo',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope: 'project',
		createdAt: '',
		lastOpenedAt: '',
	};
	const write = (rel: string, data: string | Buffer) => {
		const full = path.join(root, rel);
		mkdirSync(path.dirname(full), {recursive: true});
		writeFileSync(full, data);
	};
	return {base, root, project, write};
}

test('GIT-09 readFileSnapshot reads text, missing, binary, oversized and refuses outside links', async t => {
	const f = fixture(t);
	f.write('banner.txt', 'tide banner\nagent edit\n');
	f.write('bin.dat', Buffer.from([0x00, 0x01, 0x02]));
	f.write('big.txt', 'x'.repeat(200));
	writeFileSync(path.join(f.base, 'secret.txt'), 'nope\n');
	symlinkSync(path.join(f.base, 'secret.txt'), path.join(f.root, 'escape.txt'));

	t.deepEqual(await readFileSnapshot(f.project, 'banner.txt'), {
		kind: 'text',
		content: 'tide banner\nagent edit\n',
		bytes: 23,
	});
	t.deepEqual(await readFileSnapshot(f.project, 'deleted.txt'), {
		kind: 'missing',
	});
	t.is((await readFileSnapshot(f.project, 'bin.dat')).kind, 'binary');
	t.is((await readFileSnapshot(f.project, 'big.txt', 100)).kind, 'too-large');
	t.is((await readFileSnapshot(f.project, 'escape.txt')).kind, 'unavailable');
	t.is((await readFileSnapshot(f.project, '.git/config')).kind, 'unavailable');
	t.is(
		(await readFileSnapshot(f.project, '../secret.txt')).kind,
		'unavailable',
	);
});

test('GIT-09 differsFromSnapshot detects post-turn edits, deletions and recreations', async t => {
	const f = fixture(t);
	f.write('banner.txt', 'tide banner\nagent edit\n');
	const snap = await readFileSnapshot(f.project, 'banner.txt');
	t.false(await differsFromSnapshot(f.project, 'banner.txt', snap));

	f.write('banner.txt', 'tide banner\nagent edit\nHuman note from terminal\n');
	t.true(await differsFromSnapshot(f.project, 'banner.txt', snap));

	rmSync(path.join(f.root, 'banner.txt'));
	t.true(await differsFromSnapshot(f.project, 'banner.txt', snap));

	const missingSnap = await readFileSnapshot(f.project, 'banner.txt');
	t.is(missingSnap.kind, 'missing');
	t.false(await differsFromSnapshot(f.project, 'banner.txt', missingSnap));

	f.write('banner.txt', 'recreated\n');
	t.true(await differsFromSnapshot(f.project, 'banner.txt', missingSnap));
});
