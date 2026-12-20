import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {authorisedRoot, refuseStandalone} from '@/main/files/project-access';
import type {ProjectInfo} from '@/shared/ipc';

async function project(
	t: {teardown(fn: () => Promise<void>): void},
	scope: ProjectInfo['scope'],
): Promise<ProjectInfo> {
	const root = await realpath(
		await mkdtemp(path.join(tmpdir(), 'project-access-spec-')),
	);
	t.teardown(() => rm(root, {recursive: true, force: true}));
	return {
		id: 'project',
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'fixture',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope,
		createdAt: '',
		lastOpenedAt: '',
	};
}

test('SEC-03 a trusted, available project folder is the authorised root', async t => {
	const chosen = await project(t, 'project');
	t.is(await authorisedRoot(chosen), chosen.canonicalRoot);
});

test('SEC-03 unknown and untrusted projects get no root', async t => {
	await t.throwsAsync(authorisedRoot(undefined), {code: 'NOT_FOUND'});
	const chosen = await project(t, 'project');
	await t.throwsAsync(authorisedRoot({...chosen, trusted: false}), {
		code: 'DENIED',
	});
});

test('DEC-62 standalone threads never reach files, Git or snapshots, even when trusted', async t => {
	const standalone = await project(t, 'standalone');
	await t.throwsAsync(authorisedRoot(standalone), {
		code: 'DENIED',
		message: 'Standalone threads have no project files',
	});
	t.throws(() => refuseStandalone(standalone), {
		code: 'DENIED',
		message: 'Standalone threads have no project files',
	});
	t.notThrows(() => refuseStandalone(undefined));
	t.notThrows(() => refuseStandalone({...standalone, scope: 'project'}));
});
