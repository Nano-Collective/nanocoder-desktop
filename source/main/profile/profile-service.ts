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
import {AVATAR_FILE, PARTIAL_AVATAR} from '@/main/store/paths';
import {
	newAvatarSeed,
	type ProfileRepository,
	type StoredProfile,
} from '@/main/store/profile';
import {
	AVATAR_STORED_MAX_BYTES,
	AVATAR_STORED_SIDE,
	AVATAR_UPLOAD_MAX_BYTES,
	type AvatarPreview,
	type LocalProfile,
	type ProfileAvatar,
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
	previewAvatar(kind: ProfileAvatar['kind']): Promise<AvatarPreview | null>;
	discardAvatarPreview(id: string): Promise<void>;
	update(patch: ProfilePatch): Promise<LocalProfile>;
	randomiseAvatar(): Promise<LocalProfile>;
	chooseAvatarImage(): Promise<LocalProfile | null>;
}

export {AVATAR_FILE};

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
	type Fields = Omit<ProfilePatch, 'avatarPreviewId'>;
	let preview: ({id: string} & ({seed: string} | {png: Buffer})) | undefined;
	// A native picker can outlive the settings view that opened it.
	let avatarRequests = 0;
	let newestSaved = 0;
	let newestPreview = 0;
	const avatarSaved = (request: number) => {
		newestSaved = Math.max(newestSaved, request);
		if (newestPreview < request) preview = undefined;
	};
	let queue: Promise<unknown> = Promise.resolve();
	let pending: {partial: string; file: string} | undefined;
	const serial = <T>(action: () => Promise<T>): Promise<T> => {
		const run = queue.then(async () => {
			if (pending) {
				await rename(pending.partial, pending.file).catch(() => {
					throw unavailable();
				});
				pending = undefined;
			}
			return action();
		});
		queue = run.catch(() => undefined);
		return run;
	};
	const avatarPath = async () => path.join(await realpath(folder), AVATAR_FILE);
	const partialPath = (root: string, seed: string) =>
		path.join(root, `profile-avatar-${seed}.partial`);

	const readStoredAvatar = async (staged?: string) => {
		try {
			const file = staged ?? (await avatarPath());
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

	const saveAvatar = async (
		png: Buffer,
		request: number,
		fields: Fields = {},
	) => {
		const before = profiles.get();
		let root: string;
		try {
			root = await realpath(folder);
		} catch {
			throw unavailable();
		}
		const file = path.join(root, AVATAR_FILE);
		const seed = newAvatarSeed();
		const partial = partialPath(root, seed);
		let handle: FileHandle | undefined;
		let placed = false;
		let fieldsUpdated = false;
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
			// When replacing an existing photo, a refused update must leave that photo intact.
			let stored = before;
			if (
				before.avatarImage &&
				(fields.name !== undefined || fields.role !== undefined)
			) {
				// The same commit identifies which staged PNG to finish after a crash.
				stored = profiles.update({...fields, avatarSeed: seed});
				fieldsUpdated = true;
			}
			// Replaces the old file, or a link in its place, never a link's target.
			await rename(partial, file);
			placed = true;
			if (!before.avatarImage)
				stored = profiles.update({...fields, avatarImage: true});
			avatarSaved(request);
			await removePartials(root);
			return view(stored);
		} catch (error) {
			await handle?.close().catch(() => undefined);
			if (fieldsUpdated && !placed) {
				pending = {partial, file};
				profiles.update(before);
				pending = undefined;
			}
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
		const stored = profiles.get();
		const file = path.join(root, AVATAR_FILE);
		const partial = partialPath(root, stored.avatarSeed);
		if (!stored.avatarImage) await unlink(file).catch(() => undefined);
		else if (await readStoredAvatar(partial)) {
			pending = {partial, file};
			await rename(partial, file);
			pending = undefined;
		}
		await removePartials(root);
	}).catch(() => undefined);

	const pickPng = async () => {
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

		return decoded.png;
	};
	const nextSeed = (previousSeed: string) => {
		const current = generatedAvatarSvg(previousSeed);
		let seed = newSeed();
		for (
			let attempt = 1;
			attempt < RANDOMISE_ATTEMPTS && generatedAvatarSvg(seed) === current;
			attempt++
		)
			seed = newSeed();

		return seed;
	};
	const saveGenerated = async (
		seed: string,
		request: number,
		fields: Fields = {},
	) => {
		const before = profiles.get();
		const stored = profiles.update({
			...fields,
			avatarSeed: seed,
			avatarImage: false,
		});
		try {
			await removeAvatarFile();
		} catch (error) {
			try {
				profiles.update(before);
			} catch {
				// The next start deletes an image the store does not use.
			}
			throw error;
		}
		avatarSaved(request);
		return view(stored);
	};

	return {
		get: () => serial(() => view(profiles.get())),
		previewAvatar: async kind => {
			const request = ++avatarRequests;
			const png = kind === 'image' ? await pickPng() : null;
			if (kind === 'image' && !png) return null;
			return serial(async () => {
				if (request < newestSaved || request < newestPreview) return null;
				newestPreview = request;
				const id = randomUUID();
				if (png) {
					preview = {id, png};
					return {id, avatar: {kind: 'image', url: dataUrl('image/png', png)}};
				}
				const seed = nextSeed(
					preview && 'seed' in preview
						? preview.seed
						: profiles.get().avatarSeed,
				);
				preview = {id, seed};
				return {
					id,
					avatar: {
						kind: 'generated',
						url: dataUrl('image/svg+xml', generatedAvatarSvg(seed)),
					},
				};
			});
		},
		discardAvatarPreview: id =>
			serial(async () => {
				if (preview?.id === id) preview = undefined;
			}),
		update: ({avatarPreviewId, ...fields}) => {
			const request = avatarPreviewId ? ++avatarRequests : 0;
			return serial(async () => {
				if (!avatarPreviewId) return view(profiles.update(fields));
				if (!preview || preview.id !== avatarPreviewId)
					throw new IpcFailure(
						'UNAVAILABLE',
						'Choose your avatar again before saving.',
					);
				return 'png' in preview
					? saveAvatar(preview.png, request, fields)
					: saveGenerated(preview.seed, request, fields);
			});
		},
		randomiseAvatar: () => {
			const request = ++avatarRequests;
			return serial(() =>
				saveGenerated(nextSeed(profiles.get().avatarSeed), request),
			);
		},
		chooseAvatarImage: async () => {
			const request = ++avatarRequests;
			const png = await pickPng();
			if (!png) return null;
			return serial(() =>
				request > newestSaved ? saveAvatar(png, request) : view(profiles.get()),
			);
		},
	};
}
