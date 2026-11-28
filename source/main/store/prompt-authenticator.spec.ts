import {chmod, mkdtemp, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'ava';
import {loadPromptKey} from '@/main/store/prompt-authenticator';

test('a profile reuses its private prompt recall key after restart', async t => {
	const profile = await mkdtemp(path.join(tmpdir(), 'nd-prompt-key-'));
	t.teardown(() => rm(profile, {recursive: true, force: true}));
	const key = await loadPromptKey(profile);
	t.is(key?.byteLength, 32);
	t.deepEqual(await loadPromptKey(profile), key);
	if (process.platform !== 'win32')
		t.is((await stat(path.join(profile, 'prompt-recall.key'))).mode & 0o077, 0);
});

test('refuses malformed proof keys without overwriting them', async t => {
	const profile = await mkdtemp(path.join(tmpdir(), 'nd-prompt-key-'));
	t.teardown(() => rm(profile, {recursive: true, force: true}));
	const file = path.join(profile, 'prompt-recall.key');
	await writeFile(file, Buffer.alloc(64), {mode: 0o600});
	t.is(await loadPromptKey(profile), undefined);
	t.is((await stat(file)).size, 64);
	if (process.platform !== 'win32') {
		await writeFile(file, Buffer.alloc(32));
		await chmod(file, 0o644);
		t.is(await loadPromptKey(profile), undefined);
	}
});
