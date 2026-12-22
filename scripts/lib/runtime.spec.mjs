import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {sha256File, verifyArchive} from './runtime.mjs';

test('hashes a file, and accepts only the pinned hash', async t => {
	const dir = mkdtempSync(path.join(tmpdir(), 'nd-sha-'));
	const file = path.join(dir, 'archive');
	writeFileSync(file, 'abc');
	const abc =
		'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
	t.is(await sha256File(file), abc);
	await verifyArchive(file, abc);
	await t.throwsAsync(verifyArchive(file, 'a'.repeat(64)), {
		message:
			/^Checksum mismatch: expected aaaaaaaaaaaa\.\.\., got ba7816bf8f01\.\.\.$/,
	});
	rmSync(dir, {recursive: true, force: true});
});
