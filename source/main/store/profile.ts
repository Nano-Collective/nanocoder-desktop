import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import type {SqlDatabase, SqlValue} from '@/main/store/contracts';
import {transaction} from '@/main/store/migrations';
import {validate} from '@/main/store/validation';
import {
	PROFILE_ROLES,
	type ProfileRole,
	profileNameProblem,
} from '@/shared/profile';

export interface StoredProfile {
	name: string | null;
	role: ProfileRole | null;
	avatarSeed: string;
	// A file name inside the app's avatar folder, never a path.
	avatarFile: string | null;
}

export interface ProfileRepository {
	get(): StoredProfile;
	update(patch: Partial<StoredProfile>): StoredProfile;
}

export const AVATAR_FILE_NAME =
	/^avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/;
const AVATAR_SEED = /^[0-9a-f]{32}$/;

// Already trimmed, so what is stored is exactly what was checked.
export const localProfileName = z
	.string()
	.refine(value => value === value.trim() && !profileNameProblem(value));

const storedProfileSchema = z.strictObject({
	name: localProfileName.nullable(),
	role: z.enum(PROFILE_ROLES).nullable(),
	avatarSeed: z.string().regex(AVATAR_SEED),
	avatarFile: z.string().regex(AVATAR_FILE_NAME).nullable(),
});
const profilePatchSchema = storedProfileSchema.partial();

export function newAvatarSeed(): string {
	return randomBytes(16).toString('hex');
}

export function profileRepository(database: SqlDatabase): ProfileRepository {
	const fromRow = (row: Record<string, SqlValue>): StoredProfile =>
		validate(storedProfileSchema, {
			name: row.name,
			role: row.role,
			avatarSeed: row.avatar_seed,
			avatarFile: row.avatar_file,
		});
	const read = () => {
		const row = database
			.prepare(
				'SELECT name, role, avatar_seed, avatar_file FROM local_profile WHERE id = 1',
			)
			.get();
		return row && fromRow(row);
	};
	// The migration creates the row; this only restores it if it was deleted.
	const readOrCreate = () => {
		const existing = read();
		if (existing) return existing;
		database
			.prepare(
				'INSERT OR IGNORE INTO local_profile (id, avatar_seed) VALUES (1, ?)',
			)
			.run(newAvatarSeed());
		return read() as StoredProfile;
	};
	return {
		get: () => read() ?? transaction(database, readOrCreate),
		update: patch =>
			transaction(database, () => {
				const valid = validate(profilePatchSchema, patch);
				const next = validate(storedProfileSchema, {
					...readOrCreate(),
					...valid,
				});
				database
					.prepare(
						'UPDATE local_profile SET name = ?, role = ?, avatar_seed = ?, avatar_file = ? WHERE id = 1',
					)
					.run(next.name, next.role, next.avatarSeed, next.avatarFile);
				return next;
			}),
	};
}
