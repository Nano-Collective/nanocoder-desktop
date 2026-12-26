import {z} from 'zod';
import type {BrowserTool} from '@/main/browser-control/mcp-server';
import type {ProjectSupervisor} from '@/main/nanocoder/supervisor';

const input = z.strictObject({
	name: z.string().trim().max(80).optional(),
	instructions: z.string().max(8000).trim().min(1),
	start: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
		.refine(
			value =>
				z.iso.datetime({local: true, precision: -1}).safeParse(value).success,
		)
		.optional(),
	repeat: z.enum(['once', 'hourly', 'daily', 'weekly']).optional(),
});

export function scheduleTool(
	ask: ProjectSupervisor['askDesktop'],
): BrowserTool {
	return {
		name: 'desktop_propose_schedule',
		description:
			'When the user asks to schedule or automate work in this project, propose an editable task for human approval. Write self-contained instructions for a new chat, without secrets or conversation history. Optional start: local YYYY-MM-DDTHH:mm, otherwise after approval. Repeats count from completion. The user can edit or decline. Plans last until Desktop reloads or quits.',
		readOnly: false,
		input,
		async call(
			{projectId, sessionId},
			schedule: z.infer<typeof input>,
			signal,
		) {
			const result =
				sessionId &&
				(await ask(
					projectId,
					sessionId,
					{
						title: 'Schedule this task?',
						schedule,
						options: [
							{id: 'schedule', name: 'Approve plan', kind: 'allow_once'},
							{id: 'decline', name: 'Decline', kind: 'reject_once'},
						],
					},
					signal,
				));
			if (result === 'schedule')
				return {
					text: 'The user approved a local plan in Desktop, possibly with edits. Check Settings > Scheduled tasks for details.',
				};
			if (result === 'decline')
				return {text: 'The user declined the plan. Nothing was scheduled.'};
			return {
				text: 'Schedule review unavailable or cancelled. Nothing was scheduled.',
				isError: true,
			};
		},
	};
}
