import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, open, realpath, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';

const KEY_BYTES = 32;
const MAC_HEX_LENGTH = 32;
const MAX_CIPHERTEXT_BYTES = 4096;
const SECURE_LINUX_BACKENDS = new Set([
	'gnome_libsecret',
	'kwallet',
	'kwallet5',
	'kwallet6',
]);

interface KeyStorage {
	isEncryptionAvailable(): boolean;
	getSelectedStorageBackend?(): string;
	encryptString(plaintext: string): Buffer;
	decryptString(ciphertext: Buffer): string;
}

interface PromptHistoryScope {
	projectId: string;
	threadId: string;
	sessionId: string;
}

interface PromptScope extends PromptHistoryScope {
	turnId: string;
}

function promptMac(
	key: Uint8Array,
	scope: PromptHistoryScope,
	fields: string[],
) {
	return createHmac('sha256', key)
		.update(
			JSON.stringify([
				scope.projectId,
				scope.threadId,
				scope.sessionId,
				...fields,
			]),
			'utf8',
		)
		.digest('hex')
		.slice(0, MAC_HEX_LENGTH);
}

export function promptFingerprint(
	key: Uint8Array,
	scope: PromptHistoryScope,
	text: string,
) {
	if (key.byteLength !== KEY_BYTES || !text.trim()) return undefined;
	return promptMac(key, scope, ['text', text]);
}

export function promptTag(key: Uint8Array, scope: PromptScope, text: string) {
	const fingerprint = promptFingerprint(key, scope, text);
	if (!fingerprint) return undefined;
	return (
		fingerprint + promptMac(key, scope, ['turn', scope.turnId, fingerprint])
	);
}

export function authenticatedPromptFingerprint(
	key: Uint8Array,
	scope: PromptScope,
	tag: string,
) {
	if (key.byteLength !== KEY_BYTES || !/^[a-f0-9]{64}$/.test(tag))
		return undefined;
	const fingerprint = tag.slice(0, MAC_HEX_LENGTH);
	const expected = promptMac(key, scope, ['turn', scope.turnId, fingerprint]);
	if (
		timingSafeEqual(
			Buffer.from(expected, 'hex'),
			Buffer.from(tag.slice(MAC_HEX_LENGTH), 'hex'),
		)
	)
		return fingerprint;
	return undefined;
}

function secureCiphertext(ciphertext: Buffer, platform: NodeJS.Platform) {
	return (
		ciphertext.length > KEY_BYTES &&
		ciphertext.length <= MAX_CIPHERTEXT_BYTES &&
		// The Linux synchronous API uses v11 for keyring-backed ciphertext.
		(platform !== 'linux' ||
			ciphertext.subarray(0, 3).toString('latin1') === 'v11')
	);
}

// The caller owns the profile's single-instance lock.
export async function loadPromptKey(
	profileDirectory: string,
	storage: KeyStorage,
	platform = process.platform,
): Promise<Buffer | undefined> {
	try {
		const file = path.join(
			await realpath(profileDirectory),
			'prompt-recall.key',
		);
		let info = await lstat(file).catch(error => {
			if (error.code === 'ENOENT') return undefined;
			throw error;
		});
		if (info?.isFile() && info.size === KEY_BYTES) {
			// Discard the old plaintext key and invalidate tags made with it.
			await unlink(file);
			info = undefined;
		}
		if (
			(platform === 'linux' &&
				!SECURE_LINUX_BACKENDS.has(
					storage.getSelectedStorageBackend?.() ?? '',
				)) ||
			!storage.isEncryptionAvailable()
		)
			return undefined;
		if (!info) {
			const key = randomBytes(KEY_BYTES);
			const encrypted = storage.encryptString(key.toString('hex'));
			if (!secureCiphertext(encrypted, platform)) return undefined;
			try {
				await writeFile(file, encrypted, {
					flag: 'wx',
					mode: 0o600,
					flush: true,
				});
				return key;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
					return undefined;
			}
			info = await lstat(file);
		}
		if (
			!info.isFile() ||
			info.nlink !== 1 ||
			info.size <= KEY_BYTES ||
			info.size > MAX_CIPHERTEXT_BYTES ||
			(platform !== 'win32' && (info.mode & 0o077) !== 0)
		)
			return undefined;
		const handle = await open(
			file,
			constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
		);
		try {
			const opened = await handle.stat();
			if (
				!opened.isFile() ||
				opened.dev !== info.dev ||
				opened.ino !== info.ino ||
				opened.nlink !== 1 ||
				opened.size !== info.size ||
				(platform !== 'win32' && (opened.mode & 0o077) !== 0)
			)
				return undefined;
			const data = Buffer.alloc(info.size + 1);
			const {bytesRead} = await handle.read(data);
			const encrypted = data.subarray(0, bytesRead);
			if (bytesRead !== info.size || !secureCiphertext(encrypted, platform))
				return undefined;
			const clear = storage.decryptString(encrypted);
			return /^[a-f0-9]{64}$/.test(clear)
				? Buffer.from(clear, 'hex')
				: undefined;
		} finally {
			await handle.close();
		}
	} catch {
		return undefined;
	}
}
