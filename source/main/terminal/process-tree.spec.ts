import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {canonicalPath} from '@/main/paths';
import {
	type ProcessIdentity,
	type ProcessOperations,
	psCandidates,
	stopPosixTree,
	systemPs,
	type TerminalProcesses,
	waitForProcessExit,
} from '@/main/terminal/process-tree';

type Row = ProcessIdentity & {parent: number; group: number; state: string};
const first = 'Fri Oct 30 00:00:00 2026';
const later = 'Fri Oct 30 00:00:01 2026';
const make = (
	pid: number,
	parent = 1,
	tty = 'ttys123',
	started = first,
): Row => ({pid, parent, group: pid, tty, started, state: 'S'});
const key = ({pid, started, tty}: ProcessIdentity): ProcessIdentity => ({
	pid,
	started,
	tty,
});
const serialise = (value: Row) =>
	`${value.pid} ${value.parent} ${value.group} ${value.state} ${value.tty} ${value.started}`;
function fixture(root: Row, initial: Row[] = [root], captured: Row[] = [root]) {
	let now = 0;
	let reads = 0;
	const probes = new Map<number, number>();
	const rows = new Map(initial.map(value => [value.pid, {...value}]));
	const signals: [number, NodeJS.Signals][] = [];
	const known: TerminalProcesses = {
		root: key(root),
		members: captured.map(key),
	};
	const hooks = {
		read: (_count: number) => {},
		probe: (_pid: number, _count: number) => {},
		signal: (_pid: number, _signal: NodeJS.Signals) => {},
	};
	const operations: ProcessOperations = {
		read: async () => {
			hooks.read(++reads);
			return ['1 0 1 S ? ' + first, ...[...rows.values()].map(serialise)].join(
				'\n',
			);
		},
		probe: async pid => {
			const count = (probes.get(pid) ?? 0) + 1;
			probes.set(pid, count);
			hooks.probe(pid, count);
			const value = rows.get(pid);
			return value ? serialise(value) : '';
		},
		signal: (pid, signal) => {
			signals.push([pid, signal]);
			hooks.signal(pid, signal);
			const value = rows.get(pid);
			if (!value) throw Object.assign(new Error('gone'), {code: 'ESRCH'});
			if (signal === 'SIGSTOP') value.state = 'T';
			if (signal === 'SIGCONT') value.state = 'S';
			if (signal === 'SIGKILL') rows.delete(pid);
		},
		wait: async ms => {
			now += ms;
		},
		yield: async () => {},
		now: () => now,
	};
	return {
		known,
		operations,
		rows,
		signals,
		hooks,
		stop: () => stopPosixTree(known, operations),
	};
}

test('SEC-05 captured or apparently related main-process PID cannot become a signal target', async t => {
	const root = make(10);
	const main = make(process.pid, 10);
	const value = fixture(root, [root, main], [root, main]);
	await value.stop();
	t.false(value.signals.some(([pid]) => pid === process.pid));
	t.true(value.rows.has(process.pid));
});

test('SEC-05 reused retained PID cannot adopt an unrelated group or its descendants', async t => {
	const root = make(10);
	const old = make(11, 10);
	const replacement = {...make(11, 1, 'ttys999', later), group: 77};
	const value = fixture(
		root,
		[root, replacement, make(12, 11, 'ttys999', later)],
		[root, old],
	);
	await value.stop();
	t.false(value.signals.some(([pid]) => pid === 11 || pid === 12 || pid < 0));
	t.true(value.rows.has(11));
	t.true(value.rows.has(12));
});

test('SEC-05 a captured PID moved to another real tty cannot widen ownership', async t => {
	const root = make(10);
	const value = fixture(
		root,
		[root, make(11, 1, 'ttys999')],
		[root, make(11, 10)],
	);
	await value.stop();
	t.false(value.signals.some(([pid]) => pid === 11));
});

test('SEC-05 every KILL and failure CONT probes identity again, never signalling a replacement', async t => {
	const root = make(10);
	const child = make(11, 10);
	const value = fixture(root, [root, child], [root, child]);
	value.hooks.probe = (pid, count) => {
		if (pid === 11 && count >= 2)
			value.rows.set(11, make(11, 1, 'ttys999', later));
	};
	value.hooks.signal = (_pid, signal) => {
		if (signal === 'SIGKILL')
			throw Object.assign(new Error('denied'), {code: 'EPERM'});
	};
	await t.throwsAsync(value.stop(), {
		message: 'Terminal cleanup deadline exceeded',
	});
	t.deepEqual(
		value.signals.filter(([pid]) => pid === 11),
		[[11, 'SIGSTOP']],
	);
	t.true(
		value.signals.some(([pid, signal]) => pid === 10 && signal === 'SIGCONT'),
	);
});

test('TERM-07 freeze-then-rediscover captures a late same-PTY job before killing its parent', async t => {
	const root = make(10);
	const value = fixture(root);
	value.hooks.signal = (pid, signal) => {
		if (pid === 10 && signal === 'SIGSTOP') value.rows.set(11, make(11, 10));
		if (pid === 10 && signal === 'SIGKILL') {
			const child = value.rows.get(11);
			if (child) child.parent = 1;
		}
	};
	await value.stop();
	t.false(value.rows.has(11));
	const childKill = value.signals.findIndex(
		([pid, signal]) => pid === 11 && signal === 'SIGKILL',
	);
	const rootKill = value.signals.findIndex(
		([pid, signal]) => pid === 10 && signal === 'SIGKILL',
	);
	t.true(childKill >= 0 && childKill < rootKill);
	t.false(value.signals.some(([, signal]) => signal === 'SIGHUP'));
});

test('TERM-07 shell reaping checks start time and waits for actual disappearance', async t => {
	const root = make(10);
	const value = fixture(root, [{...root, state: 'Z'}]);
	value.hooks.probe = (_pid, count) => {
		if (count === 3) value.rows.delete(10);
	};
	await waitForProcessExit(key(root), value.operations);
	t.is(value.operations.now(), 50);
	value.rows.set(10, make(10, 1, 'ttys999', later));
	await waitForProcessExit(key(root), value.operations);
	t.is(value.operations.now(), 50);
	value.rows.set(10, {...root, state: 'Z'});
	value.hooks.probe = () => {};
	await t.throwsAsync(waitForProcessExit(key(root), value.operations), {
		message: 'Terminal cleanup deadline exceeded',
	});
});

test('SEC-05 psCandidates builds fixed FHS and Nix paths without PATH lookup', t => {
	const list = psCandidates(
		{USER: 'alice', PATH: '/tmp/custom/bin'},
		'/home/alice',
	);
	t.deepEqual(list, [
		'/bin/ps',
		'/usr/bin/ps',
		'/run/current-system/sw/bin/ps',
		'/nix/var/nix/profiles/default/bin/ps',
		'/etc/profiles/per-user/alice/bin/ps',
		'/home/alice/.nix-profile/bin/ps',
	]);
	t.false(list.includes('/tmp/custom/bin/ps'));
	for (const badUser of ['.', '..', '../bad']) {
		const filtered = psCandidates({USER: badUser}, 'relative/home');
		t.deepEqual(filtered, [
			'/bin/ps',
			'/usr/bin/ps',
			'/run/current-system/sw/bin/ps',
			'/nix/var/nix/profiles/default/bin/ps',
		]);
	}
});

test('SEC-05 systemPs resolves fallback order, refuses unsafe candidates, and reports missing executables', async t => {
	const root = await canonicalPath(
		mkdtempSync(path.join(tmpdir(), 'nanocoder-ps-')),
	);
	t.teardown(() => rmSync(root, {recursive: true, force: true}));
	const subDir = path.join(root, 'dir');
	const nonExec = path.join(root, 'non-exec');
	const firstExec = path.join(root, 'first-ps');
	const secondExec = path.join(root, 'second-ps');
	const projectRoot = path.join(root, 'project');
	const unsafeExec = path.join(projectRoot, 'ps');
	mkdirSync(subDir);
	mkdirSync(projectRoot);
	writeFileSync(nonExec, '#!/bin/sh\n');
	chmodSync(nonExec, 0o644);
	writeFileSync(firstExec, '#!/bin/sh\n');
	chmodSync(firstExec, 0o755);
	writeFileSync(secondExec, '#!/bin/sh\n');
	chmodSync(secondExec, 0o755);
	writeFileSync(unsafeExec, '#!/bin/sh\n');
	chmodSync(unsafeExec, 0o755);

	const missing = path.join(root, 'missing-ps');
	const resolved = await systemPs(
		[projectRoot],
		[
			missing,
			subDir,
			...(process.platform === 'win32' ? [] : [nonExec]),
			firstExec,
			secondExec,
		],
	);
	t.is(resolved, await canonicalPath(firstExec));

	await t.throwsAsync(
		systemPs([projectRoot], [missing, unsafeExec, secondExec]),
		{
			message: 'Unsafe system executable',
		},
	);

	await t.throwsAsync(systemPs([projectRoot], [missing, subDir]), {
		message: 'System ps executable not found',
	});
});
