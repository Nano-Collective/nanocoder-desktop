import {randomUUID} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {lstat, mkdir, open} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {resolveNanocoder} from '@/main/nanocoder/runtime';
import type {TrustRefusal} from '@/main/nanocoder/trust';
import {
	createStandaloneWorkspace,
	folderProject,
	prepareStandaloneFolder,
	runtimeLookupRoots,
	workspaceProjects,
} from '@/main/projects/standalone';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import type {ProjectInfo} from '@/shared/ipc';

const posix = process.platform === 'win32' ? test.skip : test;

function temp(t: ExecutionContext, prefix = 'nd-standalone-'): string {
	const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)));
	t.teardown(() => rmSync(dir, {recursive: true, force: true}));
	return dir;
}

async function fixture(t: ExecutionContext) {
	const userData = temp(t);
	const store = await desktopStoreFactory.open({
		databasePath: path.join(userData, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	t.teardown(() => store.close());
	return {
		userData,
		store,
		folder: path.join(userData, 'standalone'),
		workspace: createStandaloneWorkspace({store, userData}),
	};
}

function userProject(root: string): ProjectInfo {
	const now = new Date().toISOString();
	return {
		id: randomUUID(),
		canonicalRoot: root,
		sessionCwd: root,
		displayName: path.basename(root),
		trusted: false,
		defaultMode: 'normal',
		lastOpenedAt: now,
		createdAt: now,
		availability: 'available',
		scope: 'project',
	};
}

posix(
	'DEC-62 the standalone folder is created in the app data folder with owner-only access',
	async t => {
		const f = await fixture(t);
		t.false(existsSync(f.folder));
		const project = await f.workspace.project();
		t.is(project.scope, 'standalone');
		t.is(project.canonicalRoot, f.folder);
		t.is(project.sessionCwd, f.folder);
		t.false(project.trusted);
		t.true(statSync(f.folder).isDirectory());
		t.is(statSync(f.folder).mode & 0o777, 0o700);
	},
);

posix(
	'DEC-62 loose or overly strict permissions on an existing standalone folder are restored to 0700',
	async t => {
		const f = await fixture(t);
		mkdirSync(f.folder);
		chmodSync(f.folder, 0o777);
		t.is(await prepareStandaloneFolder(f.userData), f.folder);
		t.is(statSync(f.folder).mode & 0o777, 0o700);
		chmodSync(f.folder, 0o500);
		t.is(await prepareStandaloneFolder(f.userData), f.folder);
		t.is(statSync(f.folder).mode & 0o777, 0o700);
	},
);

posix(
	'DEC-62 a standalone path that is a link or a file is refused and left alone',
	async t => {
		const f = await fixture(t);
		const elsewhere = temp(t, 'nd-standalone-elsewhere-');
		const before = statSync(elsewhere).mode;
		symlinkSync(elsewhere, f.folder);
		await t.throwsAsync(f.workspace.project(), {code: 'DENIED'});
		t.true(lstatSync(f.folder).isSymbolicLink());
		t.is(statSync(elsewhere).mode, before);
		t.deepEqual(f.store.projects.list(), []);
		rmSync(f.folder);
		writeFileSync(f.folder, '');
		await t.throwsAsync(f.workspace.project(), {code: 'DENIED'});
		t.true(lstatSync(f.folder).isFile());
		t.deepEqual(f.store.projects.list(), []);
	},
);

test('DEC-62 one hidden standalone project starts in the default mode from settings', async t => {
	const f = await fixture(t);
	f.store.updateSettings({defaultMode: 'auto-accept'});
	const [first, second] = await Promise.all([
		f.workspace.project(),
		f.workspace.project(),
	]);
	t.is(first.id, second.id);
	t.is(first.displayName, 'Standalone');
	t.is(first.defaultMode, 'auto-accept');
	t.deepEqual(
		f.store.projects.list().map(project => project.scope),
		['standalone'],
	);
	t.deepEqual(workspaceProjects(f.store.projects.list()), []);
	t.is((await f.workspace.project()).id, first.id);
});

test('DEC-62 the store keeps one standalone project and never changes a scope', async t => {
	const f = await fixture(t);
	const standalone = await f.workspace.project();
	const project = userProject(temp(t, 'nd-standalone-project-'));
	f.store.projects.save(project);
	t.throws(() => f.store.projects.save({...project, scope: 'standalone'}), {
		code: 'DENIED',
	});
	t.throws(() => f.store.projects.save({...standalone, scope: 'project'}), {
		code: 'DENIED',
	});
	const second = userProject(temp(t, 'nd-standalone-second-'));
	t.throws(() => f.store.projects.save({...second, scope: 'standalone'}));
	t.is(f.store.projects.get(project.id)?.scope, 'project');
	t.is(f.store.projects.get(standalone.id)?.scope, 'standalone');
	t.is(f.store.projects.get(second.id), undefined);
	t.deepEqual(
		workspaceProjects(f.store.projects.list()).map(item => item.id),
		[project.id],
	);
});

test('DEC-62 a moved app data folder moves the standalone project and drops its trust', async t => {
	const f = await fixture(t);
	const first = await f.workspace.project();
	f.store.projects.save({...first, trusted: true});
	const moved = temp(t, 'nd-standalone-moved-');
	const next = await createStandaloneWorkspace({
		store: f.store,
		userData: moved,
	}).project();
	t.is(next.id, first.id);
	t.is(next.canonicalRoot, path.join(moved, 'standalone'));
	t.is(next.sessionCwd, next.canonicalRoot);
	t.false(next.trusted);
	t.is(f.store.projects.list().length, 1);
});

posix(
	'DEC-62 opening re-checks the standalone folder and refuses a swapped link',
	async t => {
		const f = await fixture(t);
		const project = await f.workspace.project();
		await t.notThrowsAsync(f.workspace.verify(project));
		rmSync(f.folder, {recursive: true});
		symlinkSync(temp(t, 'nd-standalone-swap-'), f.folder);
		await t.throwsAsync(f.workspace.verify(project), {code: 'DENIED'});
	},
);

test('DEC-62 verify refuses a user project and a stale standalone record', async t => {
	const f = await fixture(t);
	const project = await f.workspace.project();
	const user = userProject(temp(t, 'nd-standalone-user-'));
	f.store.projects.save(user);
	await t.throwsAsync(f.workspace.verify(user), {code: 'DENIED'});
	await t.throwsAsync(
		f.workspace.verify({...project, canonicalRoot: user.canonicalRoot}),
		{code: 'DENIED'},
	);
});

test('issue 212: a deleted standalone folder is restored before the runtime lookup', async t => {
	const f = await fixture(t);
	await f.workspace.project();
	rmSync(f.folder, {recursive: true});
	const runtime = temp(t, 'nd-standalone-runtime-');
	mkdirSync(path.join(runtime, 'dist'));
	const cli = path.join(runtime, 'dist', 'cli.js');
	writeFileSync(cli, '');
	writeFileSync(
		path.join(runtime, 'package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '1.32.0',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	const node = path.join(runtime, 'node');
	writeFileSync(node, '');
	chmodSync(node, 0o755);
	const lookup = (untrustedRoots: string[]) =>
		resolveNanocoder({
			env: {NANOCODER_DESKTOP_CLI: cli, NANOCODER_DESKTOP_NODE: node},
			platform: process.platform,
			untrustedRoots,
			readNodeVersion: async () => 'v22.20.0',
		});
	t.false(
		(await lookup(f.store.projects.list().map(item => item.canonicalRoot))).ok,
	);
	const roots = runtimeLookupRoots(f.store.projects.list(), f.userData);
	t.true(statSync(f.folder).isDirectory());
	t.deepEqual(roots, [f.folder]);
	t.true((await lookup(roots)).ok);
});

test('the runtime lookup never creates a folder outside the current app data folder', async t => {
	const f = await fixture(t);
	await f.workspace.project();
	rmSync(f.folder, {recursive: true});
	const other = temp(t, 'nd-standalone-other-');
	t.deepEqual(runtimeLookupRoots(f.store.projects.list(), other), [f.folder]);
	t.false(existsSync(f.folder));
	t.false(existsSync(path.join(other, 'standalone')));
});

function refusal(
	status: 'not-trusted' | 'changed' | 'needs-re-approval',
): TrustRefusal {
	return {
		reason: status,
		summary: 'Directory is not trusted.',
		reviewed: {status, summary: null, fingerprint: 'fingerprint-1'},
	};
}

test('DEC-62 the empty standalone folder is trusted without asking; anything else still asks (DEC-30)', async t => {
	const f = await fixture(t);
	const project = await f.workspace.project();
	const asked: string[] = [];
	const confirm = f.workspace
		.forLaunch(project)
		.confirmTrust(async (_refusal, root) => {
			asked.push(root);
			return false;
		});
	t.true(await confirm(refusal('not-trusted'), project.canonicalRoot));
	t.deepEqual(asked, []);
	const user = temp(t, 'nd-standalone-user-');
	const older = {reason: 'not-trusted' as const, summary: 'Not trusted.'};
	t.false(await confirm(older, project.canonicalRoot));
	t.false(await confirm(refusal('changed'), project.canonicalRoot));
	t.false(await confirm(refusal('needs-re-approval'), project.canonicalRoot));
	t.false(await confirm(refusal('not-trusted'), user));
	writeFileSync(path.join(project.canonicalRoot, '.env'), 'A=1\n');
	t.false(await confirm(refusal('not-trusted'), project.canonicalRoot));
	t.deepEqual(asked, [
		project.canonicalRoot,
		project.canonicalRoot,
		project.canonicalRoot,
		user,
		project.canonicalRoot,
	]);
});

test('DEC-62 the answer to the native question is kept for folders that ask', async t => {
	const f = await fixture(t);
	const user = temp(t, 'nd-standalone-user-');
	const confirm = f.workspace
		.forLaunch(userProject(user))
		.confirmTrust(async () => true);
	t.true(await confirm(refusal('not-trusted'), user));
	t.deepEqual(f.store.projects.list(), []);
	t.false(existsSync(f.folder));
});

posix(
	'DEC-62 a standalone folder swapped for a link is never trusted without asking',
	async t => {
		const f = await fixture(t);
		const project = await f.workspace.project();
		rmSync(f.folder, {recursive: true});
		symlinkSync(temp(t, 'nd-standalone-swap-'), f.folder);
		let asked = 0;
		const confirm = f.workspace.forLaunch(project).confirmTrust(async () => {
			asked++;
			return false;
		});
		t.false(await confirm(refusal('not-trusted'), project.canonicalRoot));
		t.is(asked, 1);
	},
);

test('DEC-62 only folder projects reach the browser and its agent server', t => {
	const chosen = userProject('/somewhere');
	t.is(folderProject(chosen), chosen);
	t.is(folderProject({...chosen, scope: 'standalone'}), undefined);
	t.is(folderProject(undefined), undefined);
});

test('DEC-62 the standalone path is kept for standalone threads before its project exists', async t => {
	const f = await fixture(t);
	const inside = path.join(f.folder, 'inside');
	t.true(f.workspace.reserves(f.folder));
	t.true(f.workspace.reserves(inside));
	t.false(f.workspace.reserves(f.userData));
	t.false(f.workspace.reserves(temp(t, 'nd-standalone-other-')));
	t.deepEqual(f.store.projects.list(), []);
});

posix(
	'DEC-62 a project already in the standalone path stops the standalone workspace and is left alone',
	async t => {
		const f = await fixture(t);
		mkdirSync(f.folder, {mode: 0o755});
		chmodSync(f.folder, 0o755);
		const user = userProject(f.folder);
		f.store.projects.save(user);
		await t.throwsAsync(f.workspace.project(), {
			code: 'DENIED',
			message: 'A project already uses the standalone workspace folder',
		});
		t.is(statSync(f.folder).mode & 0o777, 0o755);
		t.deepEqual(
			f.store.projects.list().map(project => project.id),
			[user.id],
		);
		await t.throwsAsync(f.workspace.forLaunch(user).verifyLaunch(), {
			code: 'DENIED',
		});
		const elsewhere = userProject(temp(t, 'nd-standalone-elsewhere-'));
		await t.notThrowsAsync(f.workspace.forLaunch(elsewhere).verifyLaunch());
	},
);

posix(
	'DEC-62 trust given without asking is checked again just before it is saved',
	async t => {
		const f = await fixture(t);
		const project = await f.workspace.project();
		const launch = f.workspace.forLaunch(project);
		const confirm = launch.confirmTrust(async () => false);
		t.true(await confirm(refusal('not-trusted'), project.canonicalRoot));
		writeFileSync(path.join(f.folder, '.env'), 'A=1\n');
		await t.throwsAsync(launch.verifyLaunch(), {code: 'DENIED'});
		rmSync(path.join(f.folder, '.env'));
		t.true(await confirm(refusal('not-trusted'), project.canonicalRoot));
		renameSync(f.folder, `${f.folder}-previous`);
		mkdirSync(f.folder, {mode: 0o700});
		await t.throwsAsync(launch.verifyLaunch(), {code: 'DENIED'});
		t.true(await confirm(refusal('not-trusted'), project.canonicalRoot));
		await t.notThrowsAsync(launch.verifyLaunch());
		// The check is used once: later launches see the files Nanocoder wrote.
		writeFileSync(path.join(f.folder, 'notes.md'), 'draft\n');
		await t.notThrowsAsync(launch.verifyLaunch());
	},
);

posix(
	'DEC-62 a concurrent folder confirmation never clears another launch automatic trust re-check',
	async t => {
		const f = await fixture(t);
		const standalone = await f.workspace.project();
		const folder = temp(t, 'nd-standalone-other-project-');
		const other = userProject(folder);
		const launchA = f.workspace.forLaunch(standalone);
		const launchB = f.workspace.forLaunch(other);
		t.true(
			await launchA.confirmTrust(async () => false)(
				refusal('not-trusted'),
				standalone.canonicalRoot,
			),
		);
		// Interleave another project's trust confirmation before launch A reaches pre-grant verifyLaunch.
		t.true(
			await launchB.confirmTrust(async () => true)(
				refusal('not-trusted'),
				other.canonicalRoot,
			),
		);
		renameSync(f.folder, `${f.folder}-swapped`);
		mkdirSync(f.folder, {mode: 0o700});
		await t.throwsAsync(launchA.verifyLaunch(), {code: 'DENIED'});
	},
);

posix(
	'DEC-62 runtime discovery awaits standalone relocation and surfaces genuine preparation failures',
	async t => {
		const f = await fixture(t);
		const first = await f.workspace.project();
		// Remove the old standalone folder as if userData moved to a new directory.
		rmSync(f.folder, {recursive: true});
		const movedUserData = temp(t, 'nd-standalone-moved-');
		const movedWorkspace = createStandaloneWorkspace({
			store: f.store,
			userData: movedUserData,
		});
		const runtimeDir = temp(t, 'nd-standalone-runtime-');
		const dist = path.join(runtimeDir, 'dist');
		const cli = path.join(dist, 'cli.js');
		const node = path.join(runtimeDir, 'node');
		mkdirSync(dist);
		writeFileSync(
			path.join(runtimeDir, 'package.json'),
			JSON.stringify({
				name: '@nanocollective/nanocoder',
				version: '1.32.0',
				bin: {nanocoder: 'dist/cli.js'},
			}),
		);
		writeFileSync(cli, '#!/usr/bin/env node\n');
		writeFileSync(node, '#!/bin/sh\n');
		chmodSync(node, 0o755);
		// Fire relocation and immediately request lookupRoots without waiting for relocation first.
		const moving = movedWorkspace.relocate();
		const roots = await movedWorkspace.lookupRoots();
		await moving;
		const expectedMoved = path.join(movedUserData, 'standalone');
		t.deepEqual(roots, [expectedMoved]);
		t.is(f.store.projects.get(first.id)?.canonicalRoot, expectedMoved);
		const resolved = await resolveNanocoder({
			env: {NANOCODER_DESKTOP_CLI: cli, NANOCODER_DESKTOP_NODE: node},
			platform: process.platform,
			untrustedRoots: roots,
			readNodeVersion: async () => 'v22.20.0',
		});
		t.true(resolved.ok);

		// A genuine preparation failure (symlink at the new location) rejects distinctly even when the old folder still exists.
		const brokenUserData = temp(t, 'nd-standalone-broken-');
		const brokenStandalone = path.join(brokenUserData, 'standalone');
		symlinkSync(temp(t, 'nd-standalone-target-'), brokenStandalone);
		const brokenWorkspace = createStandaloneWorkspace({
			store: f.store,
			userData: brokenUserData,
		});
		void brokenWorkspace.relocate().catch(() => undefined);
		await t.throwsAsync(brokenWorkspace.lookupRoots(), {code: 'DENIED'});
		// Removing the symlink lets a later lookup recover and relocate cleanly.
		rmSync(brokenStandalone);
		t.deepEqual(await brokenWorkspace.lookupRoots(), [brokenStandalone]);
	},
);

posix(
	'DEC-62 verifying a stale standalone project checks ownership before touching the folder',
	async t => {
		const f = await fixture(t);
		const previous = await f.workspace.project();
		const movedUserData = temp(t, 'nd-standalone-moved-collision-');
		const occupied = path.join(movedUserData, 'standalone');
		mkdirSync(occupied, {mode: 0o755});
		chmodSync(occupied, 0o755);
		const existing = userProject(occupied);
		f.store.projects.save(existing);
		const movedWorkspace = createStandaloneWorkspace({
			store: f.store,
			userData: movedUserData,
		});
		await t.throwsAsync(movedWorkspace.relocate(), {
			code: 'DENIED',
			message: 'A project already uses the standalone workspace folder',
		});
		t.is(statSync(occupied).mode & 0o777, 0o755);
		await t.throwsAsync(movedWorkspace.verify(previous), {code: 'DENIED'});
		t.is(statSync(occupied).mode & 0o777, 0o755);
		let asked = 0;
		const confirm = movedWorkspace
			.forLaunch(previous)
			.confirmTrust(async () => {
				asked++;
				return false;
			});
		t.false(await confirm(refusal('not-trusted'), previous.canonicalRoot));
		t.is(asked, 1);
		t.is(statSync(occupied).mode & 0o777, 0o755);

		// Verifying a stale project against an uncreated moved location does not create it either.
		const uncreatedUserData = temp(t, 'nd-standalone-moved-empty-');
		const uncreatedWorkspace = createStandaloneWorkspace({
			store: f.store,
			userData: uncreatedUserData,
		});
		await t.throwsAsync(uncreatedWorkspace.verify(previous), {code: 'DENIED'});
		t.false(existsSync(path.join(uncreatedUserData, 'standalone')));
	},
);

posix(
	'DEC-62 a case-insensitive Standalone folder is detected before changing permissions',
	async t => {
		const f = await fixture(t);
		const actual = path.join(f.userData, 'Standalone');
		mkdirSync(actual, {mode: 0o755});
		chmodSync(actual, 0o755);
		const mapAlias = (file: string) =>
			file === f.folder || file.startsWith(`${f.folder}${path.sep}`)
				? `${actual}${file.slice(f.folder.length)}`
				: file;
		const caseInsensitiveFs = {
			canonicalPath: (file: string) =>
				Promise.resolve(realpathSync.native(mapAlias(file))),
			canonicalPathSync: (file: string) => realpathSync.native(mapAlias(file)),
			lstat: (file: string) => lstat(mapAlias(file)),
			lstatSync: (file: string) => lstatSync(mapAlias(file)),
			mkdir: (file: string, options?: {mode?: number}) =>
				mkdir(mapAlias(file), options),
			open: (file: string, flags: number) => open(mapAlias(file), flags),
		};
		const workspace = createStandaloneWorkspace({
			store: f.store,
			userData: f.userData,
			fs: caseInsensitiveFs,
		});
		// Unregistered case-alias folder is refused without changing its permissions.
		await t.throwsAsync(
			prepareStandaloneFolder(f.userData, caseInsensitiveFs),
			{
				code: 'DENIED',
			},
		);
		t.is(statSync(actual).mode & 0o777, 0o755);

		// Reservation and collision checks also see the native casing of the existing folder.
		t.true(workspace.reserves(actual));
		t.true(workspace.reserves(path.join(actual, 'nested')));
		const existing = userProject(actual);
		f.store.projects.save(existing);
		await t.throwsAsync(workspace.project(), {
			code: 'DENIED',
			message: 'A project already uses the standalone workspace folder',
		});
		t.is(statSync(actual).mode & 0o777, 0o755);
		await t.throwsAsync(workspace.forLaunch(existing).verifyLaunch(), {
			code: 'DENIED',
		});

		// A symlink at the standalone path never reserves its target outside userData.
		const linkFixture = await fixture(t);
		const outside = temp(t, 'nd-standalone-link-outside-');
		symlinkSync(outside, linkFixture.folder);
		t.false(linkFixture.workspace.reserves(outside));
	},
);
