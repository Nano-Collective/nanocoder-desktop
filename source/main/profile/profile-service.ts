import {randomUUID} from 'node:crypto';
import {constants, type Stats} from 'node:fs';
import {
	type FileHandle,
	lstat,
	open,
	readdir,
	realpath,
	rename,
	unlink,
} from 'node:fs/promises';
import path from 'node:path';
import {palletface} from 'palletface';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	avatarRefusal,
	inspectAvatarImage,
	isStoredAvatarPng,
} from '@/main/profile/avatar-image';
import {readCheckedFile} from '@/main/profile/checked-file';
import {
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
	// The app's own data folder; the avatar is one fixed file name inside it.
	folder: string;
	pickImage(): Promise<string | null>;
	codec: AvatarCodec;
	newSeed?: () => string;
}

export interface ProfileService {
	get(): Promise<LocalProfile>;
	update(patch: ProfilePatch): Promise<LocalProfile>;
	randomiseAvatar(): Promise<LocalProfile>;
	chooseAvatarImage(): Promise<LocalProfile | null>;
}

export const AVATAR_FILE = 'profile-avatar.png';
const PARTIAL_AVATAR =
	/^profile-avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.partial$/;
// palletface has few distinct images, so a new seed can repeat the current one.
const RANDOMISE_ATTEMPTS = 32;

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

const isMissing = (error: unknown) =>
	error instanceof Error && 'code' in error && error.code === 'ENOENT';

const removeFailed = () =>
	new IpcFailure(
		'UNAVAILABLE',
		'your uploaded image could not be removed. try again.',
	);

const isPrivate = (info: Stats) =>
	process.platform === 'win32' ||
	((info.mode & 0o077) === 0 && info.uid === process.getuid?.());

async function readChosenImage(file: string): Promise<Buffer> {
	if (!file || file.includes('\0') || !path.isAbsolute(file))
		throw avatarRefusal.unreadable();
	let real: string;
	let info: Stats;
	try {
		real = await realpath(file);
		info = await lstat(real);
	} catch {
		throw avatarRefusal.unreadable();
	}
	// Checked before opening, so a pipe or device is never opened.
	if (!info.isFile()) throw avatarRefusal.type();
	if (info.size > AVATAR_UPLOAD_MAX_BYTES) throw avatarRefusal.size();
	const bytes = await readCheckedFile(real, info, AVATAR_UPLOAD_MAX_BYTES);
	if (!bytes) throw avatarRefusal.unreadable();
	return bytes;
}

export function createProfileService(
	options: ProfileServiceOptions,
): ProfileService {
	const {profiles, folder, codec, newSeed = newAvatarSeed} = options;
	let picking = false;
	// Avatar changes are numbered when asked for, so an upload is dropped only
	// when a randomise asked for after it has already been saved.
	let avatarRequests = 0;
	let newestSaved = 0;
	let queue: Promise<unknown> = Promise.resolve();
	const serial = <T>(action: () => Promise<T>): Promise<T> => {
		const run = queue.then(action, action);
		queue = run.catch(() => undefined);
		return run;
	};
	const avatarPath = async () => path.join(await realpath(folder), AVATAR_FILE);
	const partialPath = (root: string) =>
		path.join(root, `profile-avatar-${randomUUID()}.partial`);

	const readStoredAvatar = async () => {
		try {
			const file = await avatarPath();
			const info = await lstat(file);
			if (!info.isFile() || info.nlink !== 1 || !isPrivate(info)) return;
			const bytes = await readCheckedFile(file, info, AVATAR_STORED_MAX_BYTES);
			return bytes && isStoredAvatarPng(bytes) ? bytes : undefined;
		} catch {
			return;
		}
	};

	const view = async (stored: StoredProfile): Promise<LocalProfile> => {
		const image = stored.avatarImage ? await readStoredAvatar() : undefined;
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

	// Only the service's own partial writes. Unlinking removes a link itself,
	// never what it points to.
	const removePartials = async (root: string) => {
		const names = await readdir(root).catch(() => []);
		for (const name of names.filter(name => PARTIAL_AVATAR.test(name))) {
			const file = path.join(root, name);
			const info = await lstat(file).catch(() => undefined);
			if (info?.isFile() || info?.isSymbolicLink())
				await unlink(file).catch(() => undefined);
		}
	};

	// Removes the avatar by its own name, so a folder that cannot be listed
	// still loses it; only a missing file or folder counts as removed.
	const removeAvatarFile = async () => {
		let root: string;
		try {
			root = await realpath(folder);
		} catch (error) {
			if (isMissing(error)) return;
			throw removeFailed();
		}
		try {
			await unlink(path.join(root, AVATAR_FILE));
		} catch (error) {
			if (!isMissing(error)) throw removeFailed();
		}
		await removePartials(root);
	};

	const saveAvatar = async (png: Buffer, request: number) => {
		const before = profiles.get();
		let root: string;
		try {
			root = await realpath(folder);
		} catch {
			throw unavailable();
		}
		const file = path.join(root, AVATAR_FILE);
		const partial = partialPath(root);
		let handle: FileHandle | undefined;
		let placed = false;
		try {
			handle = await open(
				partial,
				constants.O_WRONLY |
					constants.O_CREAT |
					constants.O_EXCL |
					(constants.O_NOFOLLOW ?? 0),
				0o600,
			);
			await handle.writeFile(png);
			await handle.sync();
			await handle.close();
			handle = undefined;
			// Replaces the old file, or a link in its place, never a link's target.
			await rename(partial, file);
			placed = true;
			// Replacing an uploaded image is committed by the rename alone.
			const stored = before.avatarImage
				? before
				: profiles.update({avatarImage: true});
			newestSaved = request;
			await removePartials(root);
			return view(stored);
		} catch (error) {
			await handle?.close().catch(() => undefined);
			if (!placed) await unlink(partial).catch(() => undefined);
			else if (!before.avatarImage) await unlink(file).catch(() => undefined);
			if (error instanceof IpcFailure) throw error;
			if (error instanceof Error && 'code' in error) throw unavailable();
			throw error;
		}
	};

	// A change the app stopped in the middle of can leave a partial file, or an
	// image the store does not use; both hold a photo.
	void serial(async () => {
		const root = await realpath(folder);
		if (!profiles.get().avatarImage)
			await unlink(path.join(root, AVATAR_FILE)).catch(() => undefined);
		await removePartials(root);
	}).catch(() => undefined);

	return {
		get: () => serial(() => view(profiles.get())),
		update: patch => serial(() => view(profiles.update(patch))),
		randomiseAvatar: () => {
			const request = ++avatarRequests;
			return serial(async () => {
				const before = profiles.get();
				const current = generatedAvatarSvg(before.avatarSeed);
				let seed = newSeed();
				for (
					let attempt = 1;
					attempt < RANDOMISE_ATTEMPTS && generatedAvatarSvg(seed) === current;
					attempt++
				)
					seed = newSeed();
				// The store changes first and goes back if the image stays, so a failure
				// loses no image and success always means it is gone.
				const stored = profiles.update({avatarSeed: seed, avatarImage: false});
				try {
					await removeAvatarFile();
				} catch (error) {
					try {
						profiles.update({
							avatarSeed: before.avatarSeed,
							avatarImage: before.avatarImage,
						});
					} catch {
						// The next start deletes an image the store does not use.
					}
					throw error;
				}
				newestSaved = Math.max(newestSaved, request);
				return view(stored);
			});
		},
		chooseAvatarImage: async () => {
			if (picking)
				throw new IpcFailure('BUSY', 'the image picker is already open.');
			const request = ++avatarRequests;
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
			return serial(() =>
				request > newestSaved
					? saveAvatar(decoded.png, request)
					: view(profiles.get()),
			);
		},
	};
}
