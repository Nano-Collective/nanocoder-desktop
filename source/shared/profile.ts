import type {IpcResult} from '@/shared/ipc';

export const PROFILE_ROLES = [
	'engineer',
	'designer',
	'researcher',
	'other',
] as const;
export type ProfileRole = (typeof PROFILE_ROLES)[number];

const MAX_PROFILE_NAME_LENGTH = 64;

// What a chosen image may be before it is decoded, and what is kept of it.
export const AVATAR_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIN_SIDE = 32;
export const AVATAR_MAX_SIDE = 4096;
export const AVATAR_STORED_SIDE = 256;
export const AVATAR_STORED_MAX_BYTES = 1024 * 1024;

export const PROFILE_CHANNELS = {
	get: 'profile:get',
	update: 'profile:update',
	previewAvatar: 'profile:preview-avatar',
	discardAvatarPreview: 'profile:discard-avatar-preview',
	randomiseAvatar: 'profile:randomise-avatar',
	chooseAvatarImage: 'profile:choose-avatar-image',
} as const;

export interface ProfileAvatar {
	kind: 'generated' | 'image';
	// Always a data URL, so no file path reaches the renderer.
	url: string;
}

export interface LocalProfile {
	name: string | null;
	role: ProfileRole | null;
	avatar: ProfileAvatar;
}

export interface AvatarPreview {
	id: string;
	avatar: ProfileAvatar;
}

export interface ProfilePatch {
	avatarPreviewId?: string;
	name?: string;
	role?: ProfileRole | null;
}

export interface ProfileRequests {
	get: Record<string, never>;
	update: ProfilePatch;
	previewAvatar: {kind: ProfileAvatar['kind']};
	discardAvatarPreview: {id: string};
	randomiseAvatar: Record<string, never>;
	chooseAvatarImage: Record<string, never>;
}

export interface ProfileResults {
	get: LocalProfile;
	update: LocalProfile;
	previewAvatar: AvatarPreview | null;
	discardAvatarPreview: void;
	randomiseAvatar: LocalProfile;
	// Null when the picker was cancelled.
	chooseAvatarImage: LocalProfile | null;
}

export interface ProfileApi {
	get(): Promise<IpcResult<LocalProfile>>;
	update(patch: ProfilePatch): Promise<IpcResult<LocalProfile>>;
	previewAvatar(
		kind: ProfileAvatar['kind'],
	): Promise<IpcResult<AvatarPreview | null>>;
	discardAvatarPreview(id: string): Promise<IpcResult<void>>;
	randomiseAvatar(): Promise<IpcResult<LocalProfile>>;
	chooseAvatarImage(): Promise<IpcResult<LocalProfile | null>>;
}

// Control characters, line breaks and unpaired surrogates, which SQLite would replace.
const UNSAFE_NAME_CHARACTERS = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

export const PROFILE_NAME_PROBLEMS = {
	empty: 'enter a name.',
	tooLong: `use ${MAX_PROFILE_NAME_LENGTH} characters or fewer.`,
	unsafe: 'remove line breaks and control characters.',
} as const;

/** Why a typed name cannot be saved, or null when it can once trimmed. */
export function profileNameProblem(raw: string): string | null {
	const name = raw.trim();
	if (!name) return PROFILE_NAME_PROBLEMS.empty;
	// Counted in characters, as SQLite's length() does, not UTF-16 units. A
	// character is at most two units, so a longer string is refused unsplit.
	if (
		name.length > 2 * MAX_PROFILE_NAME_LENGTH ||
		[...name].length > MAX_PROFILE_NAME_LENGTH
	)
		return PROFILE_NAME_PROBLEMS.tooLong;
	if (UNSAFE_NAME_CHARACTERS.test(name)) return PROFILE_NAME_PROBLEMS.unsafe;
	return null;
}
