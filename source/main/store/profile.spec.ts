import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import type {StoredProfile} from '@/main/store/profile';

function fixture(t: ExecutionContext) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-profile-store-')),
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
	return {filename, driver, open};
}

test('DEC-59 a new store has one empty local profile with its own generated avatar seed', async t => {
	const first = await fixture(t).open();
	const second = await fixture(t).open();
	const profile = first.profile.get();
	t.deepEqual(
		{...profile, avatarSeed: 'seed'},
		{name: null, role: null, avatarSeed: 'seed', avatarImage: false},
	);
	t.regex(profile.avatarSeed, /^[0-9a-f]{32}$/);
	t.not(second.profile.get().avatarSeed, profile.avatarSeed);
	t.deepEqual(first.profile.get(), profile);
});

test('DEC-59 profile changes are saved together and survive reopening the store', async t => {
	const f = fixture(t);
	const store = await f.open();
	const seed = store.profile.get().avatarSeed;
	const saved = store.profile.update({name: 'Ada Lovelace', role: 'engineer'});
	t.deepEqual(saved, {
		name: 'Ada Lovelace',
		role: 'engineer',
		avatarSeed: seed,
		avatarImage: false,
	});
	t.deepEqual(store.profile.update({avatarImage: true}), {
		...saved,
		avatarImage: true,
	});
	t.deepEqual(store.profile.update({role: null}), {
		...saved,
		avatarImage: true,
		role: null,
	});
	store.close();
	const reopened = await f.open();
	t.deepEqual(reopened.profile.get(), {
		...saved,
		avatarImage: true,
		role: null,
	});
});

test('DEC-59 profile updates refuse unsafe names, unknown roles and avatar paths without changing the row', async t => {
	const store = await fixture(t).open();
	const before = store.profile.update({name: 'Ada', role: 'designer'});
	const refusals: Array<Partial<StoredProfile> & Record<string, unknown>> = [
		{name: ''},
		{name: ' Ada'},
		{name: 'Ada '},
		{name: 'x'.repeat(65)},
		{name: 'Ada\nLovelace'},
		{name: 'Ada\u0000'},
		{name: 'Ada\u2028'},
		{name: 'Ada\uD800'},
		{role: 'admin' as StoredProfile['role']},
		{name: '😀'.repeat(65)},
		{avatarImage: 1 as unknown as boolean},
		{avatarFile: '../desktop.sqlite'},
		{avatarSeed: 'not-a-seed'},
		{avatarSeed: 'A'.repeat(32)},
		{email: 'ada@example.com'},
	];
	for (const patch of refusals) {
		t.throws(() => store.profile.update(patch), {code: 'VALIDATION'});
	}
	t.deepEqual(store.profile.get(), before);
});

test('DEC-59 a name is limited to 64 characters, counted as SQLite counts them', async t => {
	const store = await fixture(t).open();
	const longest = '😀'.repeat(64);
	t.is(longest.length, 128);
	t.is(store.profile.update({name: longest}).name, longest);
	t.is(store.profile.get().name, longest);
	t.is(store.profile.update({name: 'é'.repeat(64)}).name, 'é'.repeat(64));
});

test('DEC-59 the local profile table refuses a second row and values outside its checks', async t => {
	const f = fixture(t);
	(await f.open()).close();
	const db = f.driver.open(f.filename);
	t.teardown(() => db.close());
	const seed = 'a'.repeat(32);
	t.throws(() =>
		db
			.prepare('INSERT INTO local_profile (id, avatar_seed) VALUES (2, ?)')
			.run(seed),
	);
	for (const [column, value] of [
		['role', 'admin'],
		['name', ''],
		['name', 'x'.repeat(65)],
		['avatar_seed', 'short'],
		['avatar_seed', 'G'.repeat(32)],
		['name', '😀'.repeat(65)],
		['avatar_image', 2],
		['avatar_image', 'yes'],
		['avatar_image', null],
	] as const) {
		t.throws(
			() =>
				db
					.prepare(`UPDATE local_profile SET ${column} = ? WHERE id = 1`)
					.run(value),
			undefined,
			`${column} = ${value}`,
		);
	}
	t.deepEqual(
		db
			.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid')
			.all('local_profile')
			.map(row => row.name),
		['id', 'name', 'role', 'avatar_seed', 'avatar_image'],
	);
});

test('DEC-59 a deleted profile row is recreated empty instead of failing', async t => {
	const f = fixture(t);
	const store = await f.open();
	store.profile.update({name: 'Ada'});
	store.close();
	const db = f.driver.open(f.filename);
	db.exec('DELETE FROM local_profile');
	db.close();
	const reopened = await f.open();
	const profile = reopened.profile.get();
	t.is(profile.name, null);
	t.regex(profile.avatarSeed, /^[0-9a-f]{32}$/);
	t.deepEqual(reopened.profile.update({role: 'other'}), {
		...profile,
		role: 'other',
	});
});
