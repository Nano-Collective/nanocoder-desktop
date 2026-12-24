import {z} from 'zod';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {registerHandler as registerIpcHandler} from '@/main/ipc/register';
import type {ProfileService} from '@/main/profile/profile-service';
import {
	PROFILE_CHANNELS,
	PROFILE_ROLES,
	type ProfileRequests,
	type ProfileResults,
	profileNameProblem,
} from '@/shared/profile';

export function registerProfileHandlers(
	registerHandler: typeof registerIpcHandler,
	allowedOrigins: readonly string[],
	service?: ProfileService,
): void {
	const empty = z.strictObject({});
	const schemas: {
		[K in keyof ProfileRequests]: z.ZodType<ProfileRequests[K]>;
	} = {
		get: empty,
		previewAvatar: z.strictObject({kind: z.enum(['generated', 'image'])}),
		discardAvatarPreview: z.strictObject({id: z.uuid()}),
		update: z
			.strictObject({
				name: z
					.string()
					.trim()
					.refine(name => !profileNameProblem(name))
					.optional(),
				role: z.enum(PROFILE_ROLES).nullable().optional(),
				avatarPreviewId: z.uuid().optional(),
			})
			.refine(
				patch =>
					patch.name !== undefined ||
					patch.role !== undefined ||
					patch.avatarPreviewId !== undefined,
			),
		randomiseAvatar: empty,
		chooseAvatarImage: empty,
	};
	const handle = <K extends keyof ProfileRequests>(
		key: K,
		call: (
			active: ProfileService,
			request: ProfileRequests[K],
		) => Promise<ProfileResults[K]>,
	) =>
		registerHandler(
			PROFILE_CHANNELS[key],
			schemas[key],
			async (request): Promise<ProfileResults[K]> => {
				if (!service)
					throw new IpcFailure('UNAVAILABLE', 'the profile is unavailable.');
				try {
					return await call(service, request);
				} catch (error) {
					// Only the service's own refusals reach the renderer, and nothing is logged.
					if (error instanceof IpcFailure) throw error;
					throw new IpcFailure(
						'UNAVAILABLE',
						'the profile could not be saved. try again.',
					);
				}
			},
			allowedOrigins,
		);
	handle('get', active => active.get());
	handle('previewAvatar', (active, {kind}) => active.previewAvatar(kind));
	handle('discardAvatarPreview', (active, {id}) =>
		active.discardAvatarPreview(id),
	);
	handle('update', (active, request) => active.update(request));
	handle('randomiseAvatar', active => active.randomiseAvatar());
	handle('chooseAvatarImage', active => active.chooseAvatarImage());
}
