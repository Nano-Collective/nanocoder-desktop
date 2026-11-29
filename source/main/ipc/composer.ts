import {z} from 'zod';
import type {ComposerStateService} from '@/main/composer/composer-state';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {registerHandler as registerIpcHandler} from '@/main/ipc/register';
import {
	COMPOSER_CHANNELS,
	type ComposerRequests,
	type ComposerResults,
	MAX_CITATION_COMMENT_LENGTH,
	MAX_CITATION_QUOTE_LENGTH,
	MAX_FOLLOW_UP_LENGTH,
	MAX_STASH_LENGTH,
} from '@/shared/composer';

export function registerComposerHandlers(
	registerHandler: typeof registerIpcHandler,
	allowedOrigins: readonly string[],
	service?: ComposerStateService,
): void {
	const thread = {projectId: z.uuid(), threadId: z.uuid()};
	const schemas: {
		[K in keyof ComposerRequests]: z.ZodType<ComposerRequests[K]>;
	} = {
		get: z.strictObject(thread),
		queueFollowUp: z.strictObject({
			...thread,
			text: z.string().trim().min(1).max(MAX_FOLLOW_UP_LENGTH),
		}),
		clearFollowUp: z.strictObject(thread),
		holdFollowUp: z.strictObject(thread),
		claimFollowUp: z.strictObject({
			...thread,
			mode: z.enum(['auto', 'manual']),
		}),
		addCitation: z.strictObject({
			...thread,
			rowKey: z.string().trim().min(1).max(512),
			quote: z
				.string()
				.min(1)
				.max(MAX_CITATION_QUOTE_LENGTH)
				.refine(value => value.trim().length > 0),
			comment: z
				.string()
				.max(MAX_CITATION_COMMENT_LENGTH)
				.regex(/^[^\r\n]*$/u)
				.optional(),
		}),
		removeCitation: z.strictObject({
			...thread,
			citationId: z.uuid(),
		}),
		stashDraft: z.strictObject({
			...thread,
			text: z
				.string()
				.min(1)
				.max(MAX_STASH_LENGTH)
				.refine(value => value.trim().length > 0),
		}),
		claimStash: z.strictObject({
			...thread,
			stashId: z.uuid().optional(),
		}),
		consumeStash: z.strictObject({
			...thread,
			stashId: z.uuid(),
			claimToken: z.uuid(),
		}),
	};
	const handle = <K extends keyof ComposerRequests>(
		key: K,
		call: (
			active: ComposerStateService,
			request: ComposerRequests[K],
		) => ComposerResults[K] | Promise<ComposerResults[K]>,
	) =>
		registerHandler(
			COMPOSER_CHANNELS[key],
			schemas[key],
			async (request): Promise<ComposerResults[K]> => {
				if (!service)
					throw new IpcFailure('UNAVAILABLE', 'The composer is unavailable');
				try {
					return await call(service, request);
				} catch (error) {
					// Only the service's own refusals reach the renderer.
					if (error instanceof IpcFailure) throw error;
					throw new IpcFailure(
						'UNAVAILABLE',
						'The composer request could not finish',
					);
				}
			},
			allowedOrigins,
		);
	handle('get', (active, request) => active.get(request));
	handle('queueFollowUp', (active, request) => active.queueFollowUp(request));
	handle('clearFollowUp', (active, request) => active.clearFollowUp(request));
	handle('holdFollowUp', (active, request) => active.holdFollowUp(request));
	handle('claimFollowUp', (active, request) => active.claimFollowUp(request));
	handle('addCitation', (active, request) => active.addCitationAsync(request));
	handle('removeCitation', (active, request) => active.removeCitation(request));
	handle('stashDraft', (active, request) => active.stashDraft(request));
	handle('claimStash', (active, request) => active.claimStash(request));
	handle('consumeStash', (active, request) => active.consumeStash(request));
}
