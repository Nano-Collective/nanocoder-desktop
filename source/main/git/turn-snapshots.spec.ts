import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {createFilesRuntime} from '@/main/files/runtime';
import {
	captureTurnSnapshots,
	differsFromSnapshot,
	readFileSnapshot,
} from '@/main/git/turn-snapshots';
import type {ProjectInfo} from '@/shared/ipc';

function fixture(t: {teardown(fn: () => void): void}) {
	const base = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-snap-')),
	);
	const root = path.join(base, 'repo');
	mkdirSync(root, {recursive: true});
	t.teardown(() => rmSync(base, {recursive: true, force: true}));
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

test('GIT-09 captureTurnSnapshots bounds total memory per turn', async t => {
	const f = fixture(t);
	f.write('a.txt', 'a'.repeat(60));
	f.write('b.txt', 'b'.repeat(60));
	f.write('c.txt', 'c'.repeat(20));

	const captured = await captureTurnSnapshots(
		f.project,
		['a.txt', 'b.txt', 'c.txt'],
		{fileBytes: 100, turnBytes: 100},
	);
	t.is(captured.get('a.txt')?.kind, 'text');
	t.is(captured.get('b.txt')?.kind, 'budget');
	t.is(captured.get('c.txt')?.kind, 'text');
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

test('GIT-09 createFilesRuntime keeps post-turn manual edits out of agent changes and offers live mode', async t => {
	const f = fixture(t);
	f.write('banner.txt', 'tide banner\n');
	const beforeTurn = 'tide banner\n';
	const runtime = createFilesRuntime({
		projects: () => [f.project],
		project: id => (id === f.project.id ? f.project : undefined),
		editor: () => 'system',
		send: () => undefined,
		openPath: async () => '',
		showItemInFolder: () => undefined,
		agentChanges: {
			gate: () => ({enabled: true, reason: null}),
			snapshots: () => ({
				list: async () => [
					{
						id: 'c1',
						seq: 1,
						truncateToMessageIndex: 1,
						filesChanged: ['banner.txt'],
						createdFiles: [],
					},
				],
				read: async () => ({kind: 'text', content: beforeTurn}),
			}),
		},
	});
	t.teardown(() => runtime.dispose());

	await runtime.tracker.begin(f.project.id, 'thread-1');
	f.write('banner.txt', 'tide banner\nagent edit\n');
	runtime.tracker.observe({
		type: 'turn',
		projectId: f.project.id,
		threadId: 'thread-1',
		sequence: 1,
		events: [
			{
				type: 'tool',
				id: 'edit-1',
				toolKind: 'edit',
				details: {locations: [{path: path.join(f.root, 'banner.txt')}]},
			},
		],
	});
	await runtime.tracker.end(f.project.id, 'thread-1', true);

	const filesBefore = readdirSync(f.root).sort();
	const clean = await runtime.review.agentDiff({
		projectId: f.project.id,
		path: 'banner.txt',
	});
	t.is(clean.kind, 'text');
	if (clean.kind === 'text') {
		t.false(clean.changedSinceTurn);
		t.true(clean.diff.includes('+agent edit'));
	}

	f.write('banner.txt', 'tide banner\nagent edit\nHuman note from terminal\n');
	const agentOnly = await runtime.review.agentDiff({
		projectId: f.project.id,
		path: 'banner.txt',
	});
	t.is(agentOnly.kind, 'text');
	if (agentOnly.kind === 'text') {
		t.true(agentOnly.changedSinceTurn);
		t.true(agentOnly.diff.includes('+agent edit'));
		t.false(agentOnly.diff.includes('Human note from terminal'));
	}

	const live = await runtime.review.agentDiff({
		projectId: f.project.id,
		path: 'banner.txt',
		mode: 'live',
	});
	t.is(live.kind, 'text');
	if (live.kind === 'text') {
		t.true(live.changedSinceTurn);
		t.true(live.diff.includes('+agent edit'));
		t.true(live.diff.includes('+Human note from terminal'));
	}

	t.deepEqual(readdirSync(f.root).sort(), filesBefore);
});
