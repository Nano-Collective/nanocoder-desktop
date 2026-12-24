import {chmod, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {loadPromptKey} from '@/main/store/prompt-authenticator';

function safeStorage() {
	const encrypted = Buffer.from('v11-fixture opaque output from the keyring');
	let saved: string | undefined;
	return {
		encrypted,
		isEncryptionAvailable: () => true,
		getSelectedStorageBackend: () => 'gnome_libsecret',
		encryptString(clear: string) {
			saved = clear;
			return encrypted;
		},
		decryptString(input: Buffer) {
			if (!saved || !input.equals(encrypted)) throw new Error('Invalid data');
			return saved;
		},
	};
}

test('refuses malformed encrypted keys without overwriting them', async t => {
	const profile = await mkdtemp(path.join(tmpdir(), 'nd-prompt-key-'));
	t.teardown(() => rm(profile, {recursive: true, force: true}));
	const file = path.join(profile, 'prompt-recall.key');
	const storage = safeStorage();
	const malformed = Buffer.from('v11' + 'x'.repeat(64));
	await writeFile(file, malformed, {mode: 0o600});
	t.is(await loadPromptKey(profile, storage), undefined);
	t.deepEqual(await readFile(file), malformed);
	if (process.platform !== 'win32') {
		await rm(file);
		await loadPromptKey(profile, storage);
		await chmod(file, 0o644);
		t.is(await loadPromptKey(profile, storage), undefined);
	}
});

test('Linux rejects fallback ciphertext even when the keyring is available', async t => {
	const profile = await mkdtemp(path.join(tmpdir(), 'nd-prompt-key-'));
	t.teardown(() => rm(profile, {recursive: true, force: true}));
	const file = path.join(profile, 'prompt-recall.key');
	const fallback = Buffer.from('v10' + 'x'.repeat(64));
	const storage = {
		...safeStorage(),
		encryptString: () => fallback,
		decryptString: () => 'a'.repeat(64),
	};
	t.is(await loadPromptKey(profile, storage, 'linux'), undefined);
	await t.throwsAsync(stat(file), {code: 'ENOENT'});

	await writeFile(file, fallback, {mode: 0o600});
	t.is(await loadPromptKey(profile, storage, 'linux'), undefined);
	t.deepEqual(await readFile(file), fallback);
});
