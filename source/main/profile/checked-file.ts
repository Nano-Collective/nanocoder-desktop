import {constants, type Stats} from 'node:fs';
import {type FileHandle, open} from 'node:fs/promises';

// Non-blocking, so a pipe swapped in after the check cannot stall the read.
const READ_FLAGS =
	constants.O_RDONLY |
	(constants.O_NOFOLLOW ?? 0) |
	(constants.O_NONBLOCK ?? 0);

/**
 * Reads the regular file that `checked` describes, at most `limit` bytes.
 * Answers nothing when a different file, a link or a pipe is at the path now.
 */
export async function readCheckedFile(
	file: string,
	checked: Stats,
	limit: number,
): Promise<Buffer | undefined> {
	if (!checked.isFile() || checked.size > limit) return undefined;
	let handle: FileHandle | undefined;
	try {
		handle = await open(file, READ_FLAGS);
		const opened = await handle.stat();
		if (
			!opened.isFile() ||
			opened.dev !== checked.dev ||
			opened.ino !== checked.ino ||
			opened.nlink !== checked.nlink ||
			opened.mode !== checked.mode ||
			opened.size !== checked.size
		)
			return undefined;
		const bytes = Buffer.alloc(checked.size + 1);
		let total = 0;
		while (total < bytes.length) {
			const {bytesRead} = await handle.read(
				bytes,
				total,
				bytes.length - total,
				total,
			);
			if (bytesRead === 0) break;
			total += bytesRead;
		}
		return total === checked.size ? bytes.subarray(0, total) : undefined;
	} catch {
		return undefined;
	} finally {
		await handle?.close().catch(() => undefined);
	}
}
