import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {IpcFailure} from '@/main/ipc/handle-request';
import {desktopStoreFactory} from '@/main/store';
import type {SqlDatabase, SqlDriver} from '@/main/store/contracts';
import {
	migrate,
	migrations,
	schemaVersion,
	transaction,
} from '@/main/store/migrations';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {repositories} from '@/main/store/repositories';
import {settingsPatch} from '@/main/store/validation';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

function fixture(t: ExecutionContext) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-store-')),
	);
	t.teardown(() => rmSync(root, {recursive: true, force: true}));
	const filename = path.join(root, 'desktop.sqlite');
	const driver = createNodeSqliteDriver();
	const open = async () => {
		const store = await desktopStoreFactory.open({
			databasePath: filename,
			driver,
		});
		t.teardown(() => store.close());
		return store;
	};
	return {root, filename, driver, open};
}

function project(
	root: string,
	overrides: Partial<ProjectInfo> = {},
): ProjectInfo {
	return {
		id: randomUUID(),
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'fixture',
		trusted: false,
		defaultMode: 'normal',
		lastOpenedAt: '2026-10-29T12:00:00.000Z',
		createdAt: '2026-10-29T12:00:00.000Z',
		availability: 'available',
		scope: 'project',
		...overrides,
	};
}

function thread(
	owner: ProjectInfo,
	overrides: Partial<ThreadInfo> = {},
): ThreadInfo {
	return {
		id: randomUUID(),
		projectId: owner.id,
		nanocoderSessionId: randomUUID(),
		title: 'fixture thread',
		archiveState: 'active',
		runState: 'ready',
		lastActivityAt: '2026-10-29T12:00:00.000Z',
		sessionCwd: owner.sessionCwd,
		mode: 'normal',
		viewOnlyReason: null,
		...overrides,
	};
}

function legacyMetadata(f: ReturnType<typeof fixture>, version: 1 | 2) {
	const database = f.driver.open(f.filename);
	const owner = project(f.root);
	const saved = thread(owner);
	try {
		for (const migration of migrations.slice(0, version))
			transaction(database, () => {
				database.exec(migration.sql);
				database
					.prepare('INSERT INTO schema_migration VALUES (?, ?)')
					.run(migration.version, '2026-10-29T12:00:00.000Z');
				database.exec(`PRAGMA user_version = ${migration.version}`);
			});
		const legacy = repositories(database);
		legacy.projects.save(owner);
		legacy.threads.save(saved);
	} finally {
		database.close();
	}
	return {owner, saved};
}

test('a failed manual-title migration rolls back its column and version (CHAT-12, DATA-03)', t => {
	const f = fixture(t);
	const {saved} = legacyMetadata(f, 2);
	const database = f.driver.open(f.filename);
	t.teardown(() => database.close());
	const injected: SqlDatabase = {
		...database,
		exec: sql => {
			if (sql === 'PRAGMA user_version = 3')
				throw new IpcFailure('INTERNAL', 'fixture migration failure');
			database.exec(sql);
		},
	};
	t.throws(() => migrate(injected), {code: 'INTERNAL'});
	t.is(schemaVersion(database), 2);
	t.false(
		database
			.prepare('PRAGMA table_info(thread)')
			.all()
			.some(column => column.name === 'title_manually_set'),
	);
	t.is(
		database.prepare('SELECT title FROM thread WHERE id = ?').get(saved.id)
			?.title,
		saved.title,
	);
});

test('title metadata refuses cross-project targets and non-allowlisted fields (CHAT-12, DATA-04)', async t => {
	const f = fixture(t);
	const store = await f.open();
	const owner = project(f.root);
	const saved = thread(owner);
	store.projects.save(owner);
	store.threads.save(saved);
	const input = {
		projectId: owner.id,
		threadId: saved.id,
		title: 'fixture manual',
		manuallySet: true,
	};
	t.is(store.threads.getTitleManuallySet(randomUUID(), saved.id), undefined);
	t.throws(() => store.threads.setTitle({...input, projectId: randomUUID()}), {
		code: 'NOT_FOUND',
	});
	t.throws(() => store.threads.setTitle({...input, threadId: randomUUID()}), {
		code: 'NOT_FOUND',
	});
	for (const changed of [
		{title: ''},
		{title: '   '},
		{title: 't'.repeat(501)},
		{manuallySet: 'true'},
		{threadId: 'not-an-id'},
		{projectId: 'not-an-id'},
		{prompt: 'fixture content must not persist'},
		{history: []},
	]) {
		t.throws(
			() => store.threads.setTitle({...input, ...changed} as typeof input),
			{code: 'VALIDATION'},
		);
	}
	t.throws(() => store.threads.getTitleManuallySet('not-an-id', saved.id), {
		code: 'VALIDATION',
	});
	t.deepEqual(store.threads.get(owner.id, saved.id), saved);
	t.false(store.threads.getTitleManuallySet(owner.id, saved.id));
});

for (const profile of ['011', '011 with WAL', '012 with WAL']) {
	test(`DATA-03 upgrade from ${profile} removes legacy prompt tag bytes and preserves metadata`, async t => {
		const f = fixture(t);
		const owner = project(f.root);
		const sessionId = 'workspace-v11';
		const saved = thread(owner, {nanocoderSessionId: sessionId});
		const pending = thread(owner);
		const turnId = randomUUID();
		const oldTag = '3a9d0bce'.repeat(8);
		const deletedTag = '1f6c249d'.repeat(8);
		const walTag = '8f5bae2c'.repeat(8);
		const scopedTag = '42dc86a9'.repeat(8);
		const removalDeadline = Number.MAX_SAFE_INTEGER;
		const previous = f.driver.open(f.filename);
		try {
			previous.exec('PRAGMA secure_delete = OFF');
			for (const migration of migrations.slice(0, 11)) {
				transaction(previous, () => {
					previous.exec(migration.sql);
					previous
						.prepare('INSERT INTO schema_migration VALUES (?, ?)')
						.run(migration.version, '2026-11-29T00:00:00.000Z');
					previous.exec(`PRAGMA user_version = ${migration.version}`);
				});
			}
			previous
				.prepare('INSERT INTO setting VALUES (?, ?)')
				.run('terminalAutoStart', 'true');
			const repo = repositories(previous);
			repo.projects.save(owner);
			repo.threads.save(saved);
			repo.threads.save(pending);
			repo.threads.softRemove(owner.id, pending.id, removalDeadline);
			previous
				.prepare('INSERT INTO thread_history VALUES (?, ?, 1, 0, 0, 1)')
				.run(saved.id, sessionId);
			const insertTurn = previous.prepare(
				'INSERT INTO thread_turn_identity (id, thread_id, session_id, ordinal, outcome, prompt_tag) VALUES (?, ?, ?, ?, ?, ?)',
			);
			insertTurn.run(turnId, saved.id, sessionId, 0, 'completed', oldTag);
			insertTurn.run(
				randomUUID(),
				saved.id,
				sessionId,
				1,
				'completed',
				deletedTag,
			);
			previous.exec('DELETE FROM thread_turn_identity WHERE ordinal = 1');
		} finally {
			previous.close();
		}
		for (const tag of [oldTag, deletedTag])
			t.true(readFileSync(f.filename).includes(tag));
		const fromWal = profile.endsWith('WAL');
		const alreadyCleared = profile.startsWith('012');
		if (fromWal) {
			const script = `
			const {DatabaseSync} = require('node:sqlite');
			const db = new DatabaseSync(process.argv[1]);
			db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; PRAGMA secure_delete = OFF');
			const setTag = db.prepare('UPDATE thread_turn_identity SET prompt_tag = ?');
			setTag.run(process.argv[2]);
			if (process.argv[3]) {
				db.exec('BEGIN; UPDATE thread_turn_identity SET prompt_tag = NULL; PRAGMA user_version = 12');
				db.prepare('INSERT INTO schema_migration VALUES (12, ?)').run('2026-11-29T00:00:00.000Z');
				db.exec('COMMIT');
				setTag.run(process.argv[3]);
			}
			process.kill(process.pid, 'SIGKILL');
		`;
			const crashed = spawnSync(
				process.execPath,
				['-e', script, f.filename, walTag, alreadyCleared ? scopedTag : ''],
				{stdio: 'ignore'},
			);
			t.is(crashed.error, undefined);
			t.deepEqual(
				{status: crashed.status, signal: crashed.signal},
				process.platform === 'win32'
					? {status: 1, signal: null}
					: {status: null, signal: 'SIGKILL'},
			);
			t.true(readFileSync(`${f.filename}-wal`).includes(walTag));
			t.true(readdirSync(f.root).includes('desktop.sqlite-shm'));
		}
		const store = await f.open();
		t.true(store.getSettings().terminalAutoStart);
		t.is(store.threads.get(owner.id, pending.id), undefined);
		t.is(store.threads.nextRemovalExpiry(), removalDeadline);
		const upgraded = f.driver.open(f.filename);
		t.teardown(() => upgraded.close());
		t.is(schemaVersion(upgraded), migrations.length);
		t.like(
			upgraded
				.prepare('SELECT id, outcome, prompt_tag FROM thread_turn_identity')
				.get(),
			{
				id: turnId,
				outcome: 'completed',
				prompt_tag: alreadyCleared ? scopedTag : null,
			},
		);
		const activeFiles = readdirSync(f.root).filter(name =>
			/^desktop\.sqlite(?:-wal|-shm|-journal)?$/.test(name),
		);
		for (const name of activeFiles) {
			const bytes = readFileSync(path.join(f.root, name));
			for (const tag of [oldTag, deletedTag, walTag])
				t.false(bytes.includes(tag), `legacy tag bytes in ${name}`);
		}
		const backup = readdirSync(f.root).find(name => name.includes('.backup-'));
		t.truthy(backup);
		if (backup && !alreadyCleared)
			t.true(
				readFileSync(path.join(f.root, backup)).includes(
					fromWal ? walTag : oldTag,
				),
			);
	});
}

test('a newer database is refused without backup, migration or quarantine', async t => {
	const f = fixture(t);
	const db = f.driver.open(f.filename);
	db.exec('PRAGMA user_version = 999');
	db.close();
	const before = readFileSync(f.filename);
	await t.throwsAsync(f.open, {instanceOf: IpcFailure, code: 'STORE_TOO_NEW'});
	t.deepEqual(readFileSync(f.filename), before);
	t.deepEqual(readdirSync(f.root), ['desktop.sqlite']);
});

test('a newer migration record is refused even if user_version is stale', async t => {
	const f = fixture(t);
	(await f.open()).close();
	const db = f.driver.open(f.filename);
	db.prepare('INSERT INTO schema_migration VALUES (?, ?)').run(
		999,
		'2026-10-29T12:00:00.000Z',
	);
	db.exec('PRAGMA user_version = 0');
	db.close();
	await t.throwsAsync(f.open, {code: 'STORE_TOO_NEW'});
	t.false(readdirSync(f.root).some(name => name.includes('.corrupt-')));
});

test('backup failure stops the upgrade and closes the connection', async t => {
	const f = fixture(t);
	f.driver.open(f.filename).close();
	let closed = false;
	const driver: SqlDriver = {
		open: filename => {
			const db = f.driver.open(filename);
			return {
				...db,
				close: () => {
					closed = true;
					db.close();
				},
			};
		},
		backup: async (_database, destination) => {
			writeFileSync(destination, 'incomplete');
			throw new Error('fixture sensitive details');
		},
	};
	const error = await t.throwsAsync(
		() => desktopStoreFactory.open({databasePath: f.filename, driver}),
		{code: 'INTERNAL'},
	);
	t.false(error?.message.includes('sensitive'));
	t.true(closed);
	t.deepEqual(readdirSync(f.root), ['desktop.sqlite']);
	const db = f.driver.open(f.filename);
	t.teardown(() => db.close());
	t.is(schemaVersion(db), 0);
});

test('DATA-08 quarantine keeps uploaded and staged profile images with the old database', async t => {
	const f = fixture(t);
	const avatar = 'profile-avatar.png';
	const partial = `profile-avatar-${randomUUID()}.partial`;
	writeFileSync(f.filename, 'broken database');
	for (const file of [avatar, partial, 'profile-avatar-notes.partial'])
		writeFileSync(path.join(f.root, file), file);
	const store = await f.open();
	t.teardown(() => store.close());
	t.false(store.profile.get().avatarImage);
	t.truthy(store.recoveredFrom);
	for (const file of [avatar, partial]) {
		t.false(readdirSync(f.root).includes(file));
		t.is(
			readFileSync(path.join(store.recoveredFrom as string, file), 'utf8'),
			file,
		);
	}
	t.true(readdirSync(f.root).includes('profile-avatar-notes.partial'));
});

test('corrupt bytes are moved aside and a fresh database starts (DATA-08)', async t => {
	const f = fixture(t);
	const bytes = Buffer.from('fixture invalid SQLite bytes');
	writeFileSync(f.filename, bytes);
	const store = await f.open();
	t.is(store.getSettings().defaultMode, 'normal');
	t.deepEqual(store.projects.list(), []);
	const directory = readdirSync(f.root).find(name =>
		name.includes('.corrupt-'),
	);
	t.truthy(directory);
	t.deepEqual(
		readFileSync(path.join(f.root, directory as string, 'desktop.sqlite')),
		bytes,
	);
	// The store says where the old data went, so the user can be told (P4-02).
	t.is(path.basename(store.recoveredFrom as string), directory as string);
	store.close();
	const reopened = await f.open();
	t.is(reopened.recoveredFrom, undefined);
	reopened.close();
	t.is(
		readdirSync(f.root).filter(name => name.includes('.corrupt-')).length,
		1,
	);
});

test('invalid migration records are quarantined rather than partially upgraded', async t => {
	const f = fixture(t);
	(await f.open()).close();
	const db = f.driver.open(f.filename);
	db.prepare('DELETE FROM schema_migration WHERE version = ?').run(1);
	db.close();
	(await f.open()).close();
	t.true(readdirSync(f.root).some(name => name.includes('.corrupt-')));
});

test('the store refuses secrets, transcripts, payloads, arbitrary fields and unsafe defaults before writing', async t => {
	const f = fixture(t);
	const store = await f.open();
	const marker = 'fixture-never-persist-this-content';
	const before = store.getSettings();
	for (const key of [
		'apiKey',
		'oauthToken',
		'messages',
		'fileContents',
		'toolOutput',
		'stderr',
		'draft',
	]) {
		t.throws(() => store.updateSettings({[key]: marker} as never), {
			code: 'VALIDATION',
		});
		t.throws(() => store.updateUiState({[key]: marker} as never), {
			code: 'VALIDATION',
		});
	}
	t.throws(() => store.updateSettings({defaultMode: 'yolo'} as never), {
		code: 'VALIDATION',
	});
	t.throws(() => store.updateUiState({window: {width: 100_000}} as never), {
		code: 'VALIDATION',
	});
	t.throws(
		() =>
			store.updateUiState({
				openThreadIds: Array.from({length: 101}, () => randomUUID()),
			}),
		{code: 'VALIDATION'},
	);
	t.throws(
		() =>
			store.updateUiState({
				window: {...store.getUiState().window, content: marker},
			} as never),
		{code: 'VALIDATION'},
	);
	t.deepEqual(store.getSettings(), before);
	store.close();
	for (const file of readdirSync(f.root)) {
		if (statSync(path.join(f.root, file)).isFile())
			t.false(readFileSync(path.join(f.root, file)).includes(marker));
	}
});

test('database paths cannot be relative, symlinks, directories or hard links', async t => {
	const f = fixture(t);
	const open = (filename: string) =>
		desktopStoreFactory.open({databasePath: filename, driver: f.driver});
	await t.throwsAsync(() => open('relative.sqlite'), {code: 'VALIDATION'});
	await t.throwsAsync(() => open(`${f.filename}\0`), {code: 'VALIDATION'});
	await t.throwsAsync(() => open(f.root), {code: 'DENIED'});
	const target = path.join(f.root, 'target');
	writeFileSync(target, 'fixture unchanged');
	symlinkSync(target, f.filename);
	await t.throwsAsync(f.open, {code: 'DENIED'});
	t.is(readFileSync(target, 'utf8'), 'fixture unchanged');
	rmSync(f.filename);
	linkSync(target, f.filename);
	await t.throwsAsync(f.open, {code: 'DENIED'});
	t.is(readFileSync(target, 'utf8'), 'fixture unchanged');
});

test('SQLite sidecars cannot redirect writes through symlinks', async t => {
	const f = fixture(t);
	const target = path.join(f.root, 'target');
	writeFileSync(target, 'fixture unchanged');
	for (const suffix of ['-wal', '-shm', '-journal']) {
		symlinkSync(target, f.filename + suffix);
		await t.throwsAsync(f.open, {code: 'DENIED'});
		rmSync(f.filename + suffix);
	}
	t.is(readFileSync(target, 'utf8'), 'fixture unchanged');
});

test('driver errors never expose SQLite inputs or filenames and foreign adapters are refused', async t => {
	const f = fixture(t);
	const db = f.driver.open(f.filename);
	t.teardown(() => db.close());
	t.throws(() => db.exec('fixture sensitive invalid SQL'), {
		code: 'INTERNAL',
		message: 'The desktop database could not complete the operation',
	});
	t.throws(() => db.prepare('fixture sensitive invalid SQL'), {
		code: 'INTERNAL',
	});
	await t.throwsAsync(
		() => f.driver.backup({...db}, path.join(f.root, 'backup')),
		{code: 'INTERNAL'},
	);
	await t.throwsAsync(
		() => f.driver.backup(db, path.join(f.root, 'missing', 'backup')),
		{code: 'INTERNAL'},
	);
	t.throws(() => f.driver.open(f.root), {code: 'INTERNAL'});
});

test('repositories refuse content fields, unsafe defaults, cross-project moves and path escapes', async t => {
	const f = fixture(t);
	const store = await f.open();
	const owner = project(f.root, {defaultMode: 'plan'});
	store.projects.save(owner);
	t.throws(
		() => store.projects.save({...owner, defaultMode: 'yolo'} as never),
		{code: 'VALIDATION'},
	);
	t.throws(
		() => store.projects.save({...owner, messages: ['fixture']} as never),
		{code: 'VALIDATION'},
	);
	t.throws(() => store.projects.save({...owner, sessionCwd: tmpdir()}), {
		code: 'OUTSIDE_ROOT',
	});
	t.throws(
		() =>
			store.projects.save({
				...owner,
				canonicalRoot: path.join(f.root, 'missing'),
			}),
		{code: 'DENIED'},
	);
	const row = thread(owner, {mode: 'yolo'});
	store.threads.save(row);
	t.is(store.threads.get(owner.id, row.id)?.mode, 'plan');
	t.throws(() => store.threads.save({...row, toolOutput: 'fixture'} as never), {
		code: 'VALIDATION',
	});
	t.throws(() => store.threads.save({...row, projectId: randomUUID()}), {
		code: 'NOT_FOUND',
	});
	t.throws(
		() =>
			store.threads.save({...row, sessionCwd: realpathSync.native(tmpdir())}),
		{code: 'OUTSIDE_ROOT'},
	);
	const two = project(f.root, {id: randomUUID()});
	const sub = path.join(f.root, 'sub');
	mkdirSync(sub);
	store.projects.save({...two, canonicalRoot: sub, sessionCwd: sub});
	t.throws(() => store.threads.save({...row, projectId: two.id}), {
		code: 'DENIED',
	});
	t.throws(
		() =>
			store.threads.save({
				...row,
				id: randomUUID(),
				nanocoderSessionId: row.nanocoderSessionId,
			}),
		{code: 'INTERNAL'},
	);
});

test('BRW-18 a version five database keeps its settings when the setting table learns the Nanocoder browser key, which starts off', async t => {
	const f = fixture(t);
	const database = f.driver.open(f.filename);
	try {
		for (const migration of migrations.slice(0, 5))
			transaction(database, () => {
				database.exec(migration.sql);
				database
					.prepare('INSERT INTO schema_migration VALUES (?, ?)')
					.run(migration.version, '2026-11-01T12:00:00.000Z');
				database.exec(`PRAGMA user_version = ${migration.version}`);
			});
		database
			.prepare('INSERT INTO setting VALUES (?, ?)')
			.run('publicBrowsingEnabled', 'true');
	} finally {
		database.close();
	}
	const store = await f.open();
	t.like(store.getSettings(), {
		publicBrowsingEnabled: true,
		nanocoderBrowserEnabled: false,
	});
	t.true(
		store.updateSettings({nanocoderBrowserEnabled: true})
			.nanocoderBrowserEnabled,
	);
	store.close();
	t.true((await f.open()).getSettings().nanocoderBrowserEnabled);
});

test('BRW-18 the Nanocoder browser setting accepts only a boolean', async t => {
	const store = await fixture(t).open();
	for (const value of ['yes', 1, null])
		t.throws(() =>
			store.updateSettings({nanocoderBrowserEnabled: value} as never),
		);
	t.false(store.getSettings().nanocoderBrowserEnabled);
});

test('DEC-50 the always-allowed sites are a bounded list of distinct web origins, kept across reopen', async t => {
	const f = fixture(t);
	const store = await f.open();
	t.deepEqual(store.getSettings().browserAllowedSites, []);
	store.updateSettings({
		browserAllowedSites: [
			'https://docs.example.com',
			'http://intranet.test:8080',
		],
	});
	for (const bad of [
		['https://docs.example.com/path'],
		['ftp://example.com'],
		['https://a.example', 'https://a.example'],
		['not a url'],
		Array.from({length: 201}, (_, i) => `https://s${i}.example`),
	])
		t.throws(
			() => store.updateSettings({browserAllowedSites: bad}),
			undefined,
			JSON.stringify(bad).slice(0, 60),
		);
	store.close();
	t.deepEqual((await f.open()).getSettings().browserAllowedSites, [
		'https://docs.example.com',
		'http://intranet.test:8080',
	]);
});

test('issue 71 the browser default address is only null or a web address without credentials or control characters, and auto start only a boolean (SEC-10)', async t => {
	const f = fixture(t);
	const store = await f.open();
	store.updateSettings({browserDefaultUrl: 'http://localhost:3000/'});
	const before = store.getSettings();
	for (const browserDefaultUrl of [
		'file:///etc/passwd',
		'javascript:alert(1)',
		'data:text/html,x',
		'ftp://example.com',
		'chrome://settings',
		'about:blank',
		'app://index.html',
		'http://user:pass@localhost:3000',
		'https://user@example.com/',
		'http://localhost:3000/\n',
		'\u0000http://localhost:3000/',
		'http://localhost:3000/\u007f',
		'localhost:3000',
		'not a url',
		'',
		`http://localhost:3000/${'a'.repeat(2_048 - 21)}`,
		3000,
		true,
		undefined,
		['http://localhost:3000/'],
		{url: 'http://localhost:3000/'},
	])
		t.throws(
			() => store.updateSettings({browserDefaultUrl} as never),
			{code: 'VALIDATION'},
			String(JSON.stringify(browserDefaultUrl)).slice(0, 60),
		);
	for (const terminalAutoStart of ['yes', 'true', 1, 0, null, undefined, {}])
		t.throws(() => store.updateSettings({terminalAutoStart} as never), {
			code: 'VALIDATION',
		});
	for (const key of ['browserDefaultURL', 'terminalAutoStartCommand', 'shell'])
		t.throws(() => store.updateSettings({[key]: 'x'} as never), {
			code: 'VALIDATION',
		});
	t.deepEqual(store.getSettings(), before);
	store.close();
	t.deepEqual((await f.open()).getSettings(), before);
});

test('issue 71 the renderer settings patch takes the workspace keys and still refuses every main-only key', t => {
	t.true(
		settingsPatch.safeParse({
			browserDefaultUrl: 'http://localhost:3000/',
			terminalAutoStart: true,
		}).success,
	);
	t.true(settingsPatch.safeParse({browserDefaultUrl: null}).success);
	for (const patch of [
		{browserProfiles: []},
		{browserAssignments: {}},
		{browserAllowedSites: ['https://docs.example.com']},
		{nanocoderOverridePath: null},
		{nanocoderOverridePath: '/untrusted/cli.js'},
		{browserDefaultUrl: 'file:///etc/passwd'},
		{terminalAutoStart: 'yes'},
		{unknownKey: true},
	])
		t.false(settingsPatch.safeParse(patch).success, JSON.stringify(patch));
});

test('DEC-62 upgrading keeps existing projects in the project scope and allows one standalone workspace', async t => {
	const f = fixture(t);
	const id = randomUUID();
	const previous = f.driver.open(f.filename);
	try {
		for (const migration of migrations.slice(0, 18))
			transaction(previous, () => {
				previous.exec(migration.sql);
				previous
					.prepare('INSERT INTO schema_migration VALUES (?, ?)')
					.run(migration.version, '2026-12-20T12:00:00.000Z');
				previous.exec(`PRAGMA user_version = ${migration.version}`);
			});
		previous
			.prepare(`
			INSERT INTO project (
				id, canonical_root, session_cwd, display_name, trusted, default_mode,
				last_opened_at, created_at
			) VALUES (?, ?, ?, 'fixture', 1, 'normal', ?, ?)
		`)
			.run(
				id,
				f.root,
				f.root,
				'2026-12-20T12:00:00.000Z',
				'2026-12-20T12:00:00.000Z',
			);
	} finally {
		previous.close();
	}
	const store = await f.open();
	t.like(store.projects.get(id), {scope: 'project', trusted: true});
	store.close();
	const upgraded = f.driver.open(f.filename);
	t.teardown(() => upgraded.close());
	t.is(schemaVersion(upgraded), 20);
	t.is(
		upgraded.prepare('SELECT enabled FROM usage_settings').get()?.enabled,
		0,
	);
	t.is(upgraded.prepare('SELECT count(*) AS n FROM usage_turn').get()?.n, 0);
	t.throws(() => upgraded.prepare("UPDATE project SET scope = 'shared'").run());
	const standalone = upgraded.prepare(`
		INSERT INTO project (
			id, canonical_root, session_cwd, display_name, trusted, default_mode,
			last_opened_at, created_at, scope
		) VALUES (?, ?, ?, 'Standalone', 0, 'normal', ?, ?, 'standalone')
	`);
	const insert = (name: string) =>
		standalone.run(
			randomUUID(),
			path.join(f.root, name),
			path.join(f.root, name),
			'2026-12-20T12:00:00.000Z',
			'2026-12-20T12:00:00.000Z',
		);
	insert('standalone-a');
	t.throws(() => insert('standalone-b'));
});
