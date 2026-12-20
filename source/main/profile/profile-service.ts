import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {
	type FileHandle,
	lstat,
	mkdir,
	open,
	readdir,
	rm,
	stat,
} from 'node:fs/promises';
import path from 'node:path';
import {palletface} from 'palletface';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	avatarRefusal,
	inspectAvatarImage,
	isStoredAvatarPng,
} from '@/main/profile/avatar-image';
import {
	AVATAR_FILE_NAME,
	newAvatarSeed,
	type ProfileRepository,
	type StoredProfile,
} from '@/main/store/profile';
import {
	AVATAR_STORED_MAX_BYTES,
	AVATAR_STORED_SIDE,
	AVATAR_UPLOAD_MAX_BYTES,
	type LocalProfile,
	type ProfilePatch,
} from '@/shared/profile';

export interface AvatarCodec {
	/** Decodes an image and returns its pixel size and its centre square as a PNG `side` pixels wide. */
	squarePng(
		bytes: Buffer,
		side: number,
	): {width: number; height: number; png: Buffer};
}

export interface ProfileServiceOptions {
	profiles: ProfileRepository;
	// The app's own avatar folder; only file names from the store are joined to it.
	directory: string;
	pickImage(): Promise<string | null>;
	codec: AvatarCodec;
}

export interface ProfileService {
	get(): Promise<LocalProfile>;
	update(patch: ProfilePatch): Promise<LocalProfile>;
	randomiseAvatar(): Promise<LocalProfile>;
	chooseAvatarImage(): Promise<LocalProfile | null>;
}

const CIRCLE_CLIP =
	/<defs><clipPath id="[^"]*"><circle [^>]*\/><\/clipPath><\/defs>/;
const CLIP_ATTRIBUTE = / clip-path="url\(#[^)]*\)"/;

/** The default avatar. palletface clips it to a circle, which is removed so it stays square. */
export function generatedAvatarSvg(seed: string): string {
	return palletface(seed, {style: 'pixel-emotes', px: AVATAR_STORED_SIDE})
		.replace(CIRCLE_CLIP, '')
		.replace(CLIP_ATTRIBUTE, '');
}

const dataUrl = (type: string, bytes: string | Buffer) =>
	`data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

const unavailable = () =>
	new IpcFailure('UNAVAILABLE', 'the avatar could not be saved. try again.');

async function readBounded(
	handle: FileHandle,
	limit: number,
): Promise<Buffer | undefined> {
	const buffer = Buffer.alloc(limit + 1);
	let total = 0;
	while (total < buffer.length) {
		const {bytesRead} = await handle.read(
			buffer,
			total,
			buffer.length - total,
			total,
		);
		if (bytesRead === 0) break;
		total += bytesRead;
	}
	return total > limit ? undefined : buffer.subarray(0, total);
}

async function readChosenImage(file: string): Promise<Buffer> {
	if (!file || file.includes('\0') || !path.isAbsolute(file))
		throw avatarRefusal.unreadable();
	let handle: FileHandle | undefined;
	try {
		// Checked before opening, so a pipe or device is never opened.
		const info = await stat(file).catch(() => {
			throw avatarRefusal.unreadable();
		});
		if (!info.isFile()) throw avatarRefusal.type();
		if (info.size > AVATAR_UPLOAD_MAX_BYTES) throw avatarRefusal.size();
		handle = await open(file, 'r');
		if (!(await handle.stat()).isFile()) throw avatarRefusal.type();
		const bytes = await readBounded(handle, AVATAR_UPLOAD_MAX_BYTES);
		if (!bytes) throw avatarRefusal.size();
		return bytes;
	} catch (error) {
		if (error instanceof IpcFailure) throw error;
		throw avatarRefusal.unreadable();
	} finally {
		await handle?.close().catch(() => undefined);
	}
}

export function createProfileService(
	options: ProfileServiceOptions,
): ProfileService {
	const {profiles, directory, codec} = options;
	let picking = false;
	let queue: Promise<unknown> = Promise.resolve();
	const serial = <T>(action: () => Promise<T>): Promise<T> => {
		const run = queue.then(action, action);
		queue = run.catch(() => undefined);
		return run;
	};

	const isPrivateDirectory = async () => {
		try {
			return (await lstat(directory)).isDirectory();
		} catch {
			return false;
		}
	};

	const readStoredAvatar = async (name: string) => {
		if (!AVATAR_FILE_NAME.test(name) || !(await isPrivateDirectory())) return;
		const file = path.join(directory, name);
		let handle: FileHandle | undefined;
		try {
			const info = await lstat(file);
			if (!info.isFile() || info.size > AVATAR_STORED_MAX_BYTES) return;
			handle = await open(
				file,
				constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
			);
			if (!(await handle.stat()).isFile()) return;
			const bytes = await readBounded(handle, AVATAR_STORED_MAX_BYTES);
			return bytes && isStoredAvatarPng(bytes) ? bytes : undefined;
		} catch {
			return;
		} finally {
			await handle?.close().catch(() => undefined);
		}
	};

	const view = async (stored: StoredProfile): Promise<LocalProfile> => {
		const image = stored.avatarFile
			? await readStoredAvatar(stored.avatarFile)
			: undefined;
		return {
			name: stored.name,
			role: stored.role,
			avatar: image
				? {kind: 'image', url: dataUrl('image/png', image)}
				: {
						kind: 'generated',
						url: dataUrl(
							'image/svg+xml',
							generatedAvatarSvg(stored.avatarSeed),
						),
					},
		};
	};

	const removeOtherAvatars = async (keep: string | null) => {
		if (!(await isPrivateDirectory())) return;
		const names = await readdir(directory).catch(() => []);
		await Promise.all(
			names
				.filter(name => name !== keep && AVATAR_FILE_NAME.test(name))
				.map(name =>
					rm(path.join(directory, name), {force: true}).catch(() => undefined),
				),
		);
	};

	const saveAvatar = async (png: Buffer) => {
		const name = `avatar-${randomUUID()}.png`;
		const file = path.join(directory, name);
		let handle: FileHandle | undefined;
		try {
			await mkdir(directory, {recursive: true, mode: 0o700});
			if (!(await isPrivateDirectory())) throw unavailable();
			handle = await open(file, 'wx', 0o600);
			await handle.writeFile(png);
			await handle.close();
			handle = undefined;
			const stored = profiles.update({avatarFile: name});
			await removeOtherAvatars(name);
			return view(stored);
		} catch (error) {
			await handle?.close().catch(() => undefined);
			if (handle !== undefined || (await isPrivateDirectory()))
				await rm(file, {force: true}).catch(() => undefined);
			if (error instanceof IpcFailure) throw error;
			if (error instanceof Error && 'code' in error) throw unavailable();
			throw error;
		}
	};

	return {
		get: () => serial(() => view(profiles.get())),
		update: patch => serial(() => view(profiles.update(patch))),
		randomiseAvatar: () =>
			serial(async () => {
				const stored = profiles.update({
					avatarSeed: newAvatarSeed(),
					avatarFile: null,
				});
				await removeOtherAvatars(null);
				return view(stored);
			}),
		chooseAvatarImage: async () => {
			if (picking)
				throw new IpcFailure('BUSY', 'the image picker is already open.');
			picking = true;
			let file: string | null;
			try {
				file = await options.pickImage();
			} finally {
				picking = false;
			}
			if (file === null) return null;
			const bytes = await readChosenImage(file);
			const header = inspectAvatarImage(bytes);
			let decoded: ReturnType<AvatarCodec['squarePng']>;
			try {
				decoded = codec.squarePng(bytes, AVATAR_STORED_SIDE);
			} catch {
				throw avatarRefusal.unreadable();
			}
			// A decoder may apply the image's rotation, so swapped sides still match.
			const matches =
				(decoded.width === header.width && decoded.height === header.height) ||
				(decoded.width === header.height && decoded.height === header.width);
			if (!matches || !isStoredAvatarPng(decoded.png))
				throw avatarRefusal.unreadable();
			return serial(() => saveAvatar(decoded.png));
		},
	};
}
