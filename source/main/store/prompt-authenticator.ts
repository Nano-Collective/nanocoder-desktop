import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import path from 'node:path';

const KEY_BYTES = 32;

export interface PromptScope {
	projectId: string;
	threadId: string;
	sessionId: string;
	turnId: string;
}

export function promptTag(key: Uint8Array, scope: PromptScope, text: string) {
	if (key.byteLength !== KEY_BYTES || !text.trim()) return undefined;
	return createHmac('sha256', key)
		.update(
			JSON.stringify([
				scope.projectId,
				scope.threadId,
				scope.sessionId,
				scope.turnId,
				text,
			]),
			'utf8',
		)
		.digest('hex');
}

export function promptTagMatches(
	key: Uint8Array,
	scope: PromptScope,
	text: string,
	tag: string,
) {
	const expected = promptTag(key, scope, text);
	if (!expected || !/^[a-f0-9]{64}$/.test(tag)) return false;
	return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(tag, 'hex'));
}

// The caller supplies the profile's userData directory; key material never enters SQLite.
export async function loadPromptKey(
	profileDirectory: string,
): Promise<Buffer | undefined> {
	try {
		const file = path.join(
			await realpath(profileDirectory),
			'prompt-recall.key',
		);
		let info;
		try {
			info = await lstat(file);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
			try {
				const handle = await open(file, 'wx', 0o600);
				try {
					await handle.writeFile(randomBytes(KEY_BYTES));
					await handle.sync();
				} finally {
					await handle.close();
				}
			} catch {
				/* Another owner may have created it; inspect below. */
			}
			info = await lstat(file);
		}
		if (
			!info.isFile() ||
			info.nlink !== 1 ||
			info.size !== KEY_BYTES ||
			(process.platform !== 'win32' && (info.mode & 0o077) !== 0)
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
				opened.size !== KEY_BYTES ||
				(process.platform !== 'win32' && (opened.mode & 0o077) !== 0)
			)
				return undefined;
			const key = Buffer.alloc(KEY_BYTES + 1);
			const {bytesRead} = await handle.read(key);
			return bytesRead === KEY_BYTES ? key.subarray(0, KEY_BYTES) : undefined;
		} finally {
			await handle.close();
		}
	} catch {
		return undefined;
	}
}
