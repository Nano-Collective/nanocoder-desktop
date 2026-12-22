import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import type {ContentBlock} from '@agentclientprotocol/sdk';
import test from 'ava';
import {readTextForAgent} from '@/main/files/acp-fs';
import {resolveAttachments} from '@/main/files/attachments';
import {createFilesRuntime} from '@/main/files/runtime';
import {connectNanocoder} from '@/main/nanocoder/acp-client';
import {
	clientInfo,
	createWorkFolder,
	requireCli,
	runtime,
	setupProject,
} from '@/main/nanocoder/fixtures/real-nanocoder';
import type {Reply} from '@/main/nanocoder/fixtures/scripted-provider';
import {trustDirectory} from '@/main/nanocoder/trust';
import {toTurnEvent} from '@/main/nanocoder/turn-events';
import type {ProjectInfo, PromptAttachment, TurnEvent} from '@/shared/ipc';

// A real Nanocoder against a scripted model, as the *.acp.ts tests do. These
// close two gaps the fake agent cannot: how Nanocoder treats attached files
// (FILE-08, ACP-11, SEC-20) and how its autoCommit shows in the review (GIT-12).
const folder = createWorkFolder('nd-files-');
test.before(requireCli);
test.after.always(folder.remove);

const projectFor = (root: string): ProjectInfo => ({
	id: 'project',
	canonicalRoot: root,
	sessionCwd: root,
	displayName: 'project',
	trusted: true,
	defaultMode: 'normal',
	availability: 'available',
	scope: 'project',
	createdAt: '',
	lastOpenedAt: '',
});

const filesFor = (root: string) =>
	createFilesRuntime({
		projects: () => [projectFor(root)],
		project: () => projectFor(root),
		editor: () => 'system',
		send: () => {},
		openPath: async () => '',
		showItemInFolder: () => {},
	});

// The blocks the desktop would send, built by the production resolver.
async function attachmentBlocks(
	root: string,
	attachments: PromptAttachment[],
	embedded: boolean,
): Promise<ContentBlock[]> {
	const files = filesFor(root);
	try {
		const resolved = await resolveAttachments(
			files.files,
			projectFor(root),
			attachments,
			embedded,
		);
		return resolved.blocks;
	} finally {
		files.dispose();
	}
}

// Everything the model was sent, as one string, so a test can look for text.
const seenByModel = (
	requests: Array<{messages: Array<{role: string; content?: unknown}>}>,
) => JSON.stringify(requests.map(request => request.messages));

async function turn(
	name: string,
	script: Reply[],
	options: {
		prepare?: (root: string, configFile: string) => void;
		blocks?: (root: string) => Promise<ContentBlock[]> | ContentBlock[];
		text?: string;
		mode?: 'normal' | 'auto-accept';
		onUpdate?: (event: TurnEvent) => void;
		before?: () => Promise<void>;
		after?: (succeeded: boolean) => Promise<void>;
	} = {},
) {
	const {root, provider, env} = await setupProject(folder.work, name, script);
	options.prepare?.(
		root,
		path.join(String(env.NANOCODER_CONFIG_DIR), 'agents.config.json'),
	);
	await trustDirectory({runtime, root, env});
	const connection = await connectNanocoder({
		runtime,
		root,
		clientInfo,
		env,
		onUpdate: update => {
			const event = toTurnEvent(update);
			if (event) options.onUpdate?.(event);
		},
	});
	try {
		const session = await connection.newSession(options.mode ?? 'normal');
		const blocks = await options.blocks?.(root);
		await options.before?.();
		let succeeded = false;
		const result = await connection
			.prompt(session.id, options.text ?? 'Use the attached file.', blocks)
			.then(value => {
				succeeded = value.stopReason === 'end_turn';
				return value;
			})
			.finally(() => options.after?.(succeeded));
		return {
			root,
			result,
			requests: provider.requests,
			embeddedContext: connection.agent.capabilities.prompt.embeddedContext,
		};
	} finally {
		await connection.close();
		await provider.close();
	}
}

const secret = 'LINKED-FILE-CONTENT-7f3a';

test('FILE-08 ACP-11 a linked file is read back through the checked handler and reaches the model', async t => {
	t.timeout(120_000);
	const outcome = await turn('linked', [{text: 'Read it.'}], {
		prepare: root => {
			mkdirSync(path.join(root, 'src'));
			// UTF-16 on disk: only the desktop's checked read decodes it, whereas
			// Nanocoder's own fallback read would show garbled text.
			writeFileSync(
				path.join(root, 'src/notes.txt'),
				Buffer.concat([
					Buffer.from([0xff, 0xfe]),
					Buffer.from(`${secret}\n`, 'utf16le'),
				]),
			);
		},
		blocks: async root => {
			const blocks = await attachmentBlocks(
				root,
				[{kind: 'file', path: 'src/notes.txt'}],
				false,
			);
			t.is(blocks[0].type, 'resource_link');
			return blocks;
		},
	});
	t.is(outcome.result.stopReason, 'end_turn');
	// The desktop sends a link only when Nanocoder does not take embedded context.
	t.false(outcome.embeddedContext);
	t.true(seenByModel(outcome.requests).includes(secret));
});

test('SEC-20 the desktop refuses to read outside the project, but Nanocoder then reads a linked file itself', async t => {
	t.timeout(120_000);
	const outside = path.join(folder.work, 'outside-secret.txt');
	writeFileSync(outside, 'OUTSIDE-SECRET-91bd\n');
	let root = '';
	const outcome = await turn('outside', [{text: 'Done.'}], {
		prepare: project => {
			root = project;
		},
		blocks: () => [
			{
				type: 'resource_link',
				uri: pathToFileURL(outside).href,
				name: 'outside-secret.txt',
				mimeType: 'text/plain',
			},
		],
	});
	t.is(outcome.result.stopReason, 'end_turn');
	// The desktop's own answer is refused...
	await t.throwsAsync(() => readTextForAgent(root, {path: outside}));
	// ...but a pinned Nanocoder falls back to reading the linked file from disk
	// after a refused client read. SEC-20 bounds the desktop's answer, not the
	// agent, which is why attachments are only ever built from checked files and
	// never from a path the page chose (resolveAttachments).
	t.true(
		seenByModel(outcome.requests).includes('OUTSIDE-SECRET-91bd'),
		'The pinned Nanocoder no longer falls back to reading a linked file itself: this is not a desktop defect, so update planning/files-and-review.md',
	);
});
