import {stat} from 'node:fs/promises';
import path from 'node:path';
import {refuseGitFolder} from '@/main/files/file-service';
import {FILE_LIMITS} from '@/main/files/limits';
import {authorisedRoot} from '@/main/files/project-access';
import {
	openVerified,
	relativeSegments,
	resolveInside,
} from '@/main/files/safe-path';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {ProjectInfo} from '@/shared/ipc';

const TURN_SNAPSHOT_LIMITS = {
	fileBytes: FILE_LIMITS.previewBytes,
	turnBytes: 8 * 1_048_576,
} as const;

export type TurnFileSnapshot =
	| {kind: 'text'; content: string; bytes: number}
	| {kind: 'missing'}
	| {kind: 'binary' | 'too-large' | 'budget' | 'unavailable'; reason: string};

export async function readFileSnapshot(
	project: ProjectInfo | undefined,
	input: string,
	fileBytes: number = TURN_SNAPSHOT_LIMITS.fileBytes,
): Promise<TurnFileSnapshot> {
	let root: string;
	let segments: string[];
	try {
		root = await authorisedRoot(project);
		segments = relativeSegments(input);
		if (segments.length === 0)
			return {kind: 'unavailable', reason: 'Choose a file to compare.'};
		refuseGitFolder(segments);
	} catch (error) {
		return {
			kind: 'unavailable',
			reason:
				error instanceof IpcFailure
					? error.message
					: 'The file could not be read.',
		};
	}

	let resolved: Awaited<ReturnType<typeof resolveInside>>;
	try {
		resolved = await resolveInside(root, input);
		refuseGitFolder(
			path.relative(root, resolved.real).split(path.sep).filter(Boolean),
		);
	} catch (error) {
		if (error instanceof IpcFailure && error.code === 'NOT_FOUND')
			return {kind: 'missing'};
		return {
			kind: 'unavailable',
			reason:
				error instanceof IpcFailure
					? error.message
					: 'The file could not be read.',
		};
	}

	let info: Awaited<ReturnType<typeof stat>>;
	try {
		info = await stat(resolved.real);
	} catch (error) {
		const err = error as NodeJS.ErrnoException;
		if (err.code === 'ENOENT') return {kind: 'missing'};
		return {kind: 'unavailable', reason: 'The file could not be read.'};
	}
	if (!info.isFile())
		return {kind: 'unavailable', reason: 'This is not a regular file.'};
	if (info.size > fileBytes)
		return {
			kind: 'too-large',
			reason:
				"This file's end-of-turn version is larger than 1 MiB. Open the file in an editor to review it.",
		};

	let bytes: Buffer;
	try {
		const handle = await openVerified(resolved.real);
		try {
			const fdInfo = await handle.stat();
			if (!fdInfo.isFile())
				return {kind: 'unavailable', reason: 'This is not a regular file.'};
			if (fdInfo.size > fileBytes)
				return {
					kind: 'too-large',
					reason:
						"This file's end-of-turn version is larger than 1 MiB. Open the file in an editor to review it.",
				};
			const chunks: Buffer[] = [];
			let total = 0;
			const chunkSize = Math.min(Math.max(fdInfo.size, 4_096), fileBytes + 1);
			const buf = Buffer.allocUnsafe(chunkSize);
			while (total <= fileBytes) {
				const {bytesRead} = await handle.read(
					buf,
					0,
					Math.min(buf.length, fileBytes + 1 - total),
					total,
				);
				if (bytesRead === 0) break;
				chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
				total += bytesRead;
			}
			bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
		} finally {
			await handle.close();
		}
	} catch (error) {
		const err = error as NodeJS.ErrnoException;
		if (err.code === 'ENOENT') return {kind: 'missing'};
		return {
			kind: 'unavailable',
			reason:
				error instanceof IpcFailure
					? error.message
					: 'The file could not be read.',
		};
	}

	if (bytes.length > fileBytes)
		return {
			kind: 'too-large',
			reason:
				"This file's end-of-turn version is larger than 1 MiB. Open the file in an editor to review it.",
		};
	if (bytes.includes(0))
		return {
			kind: 'binary',
			reason: 'This is a binary file, so there is no text diff.',
		};
	return {kind: 'text', content: bytes.toString('utf8'), bytes: bytes.length};
}

export async function captureTurnSnapshots(
	project: ProjectInfo | undefined,
	paths: readonly string[],
	limits: {fileBytes: number; turnBytes: number} = TURN_SNAPSHOT_LIMITS,
): Promise<ReadonlyMap<string, TurnFileSnapshot>> {
	const snapshots = new Map<string, TurnFileSnapshot>();
	let usedBytes = 0;
	for (const filePath of paths) {
		const snap = await readFileSnapshot(project, filePath, limits.fileBytes);
		if (snap.kind === 'text') {
			if (usedBytes + snap.bytes > limits.turnBytes) {
				snapshots.set(filePath, {
					kind: 'budget',
					reason:
						'An end-of-turn copy was not kept because the turn snapshot limit was reached, so every change is shown.',
				});
				continue;
			}
			usedBytes += snap.bytes;
		}
		snapshots.set(filePath, snap);
	}
	return snapshots;
}

export async function differsFromSnapshot(
	project: ProjectInfo | undefined,
	input: string,
	snapshot: TurnFileSnapshot,
): Promise<boolean> {
	if (snapshot.kind !== 'text' && snapshot.kind !== 'missing') return false;
	const live = await readFileSnapshot(project, input);
	if (snapshot.kind === 'missing') return live.kind !== 'missing';
	return live.kind !== 'text' || live.content !== snapshot.content;
}
