import {readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {expect, type Page, test} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {type ThreadRequest} from '@/shared/ipc';
import {showDraftInRail} from './qa/rail-draft';
import {openSeededProject} from './qa/seeded-project';
import {turnEnded} from './qa/turn-state';
import {
	type Capture,
	type FixtureEdit,
	launchCapture,
	setTheme,
} from './qa/ui-capture/harness';
import {visibleTextContrast} from './qa/ui-contrast';
import {openWorkbenchTab} from './qa/workbench';

const stashChord = process.platform === 'darwin' ? 'Meta+s' : 'Control+s';
const message = (page: Page) =>
	page.getByRole('textbox', {name: 'message', exact: true});
const cancel = (page: Page) =>
	page.getByRole('button', {name: 'cancel turn', exact: true});
const allow = (page: Page) =>
	page.getByRole('radio', {name: 'Allow', exact: true});
const chip = (page: Page) =>
	page
		.getByRole('form', {name: 'composer', exact: true})
		.getByRole('region', {name: 'queued follow-up', exact: true});
const sendQueued = (page: Page) =>
	chip(page).getByRole('button', {name: 'send follow-up', exact: true});
const stashControl = (page: Page) =>
	page.getByRole('combobox', {name: 'stashed drafts', exact: true});
const userMessages = (page: Page, text: string) =>
	page
		.getByRole('list', {name: 'conversation', exact: true})
		.locator('.gate-message-user')
		.getByText(text, {exact: true});

async function showDraft(page: Page) {
	await page
		.getByRole('button', {name: 'Show saved draft', exact: true})
		.click();
	await expect(message(page)).toBeVisible();
}

async function approve(page: Page) {
	await allow(page).check();
	await page.getByRole('button', {name: 'Confirm', exact: true}).click();
}

async function enter(page: Page, text: string) {
	await message(page).fill(text);
	await message(page).press('Enter');
}

async function armed(page: Page, text: string) {
	await expect(chip(page)).toHaveAttribute('data-status', 'armed');
	await expect(chip(page)).toContainText(text);
	await expect(sendQueued(page)).toHaveCount(0);
	await expect(message(page)).toHaveValue('');
}

async function held(page: Page, text: string) {
	await expect(chip(page)).toHaveAttribute('data-status', 'held');
	await expect(chip(page)).toContainText(text);
	await expect(sendQueued(page)).toBeEnabled();
	await expect(userMessages(page, text)).toHaveCount(0);
}

function assertPrivateBytes(file: string, sentinel: string) {
	expect(readFileSync(file).includes(sentinel), file).toBe(false);
}

function scanProfile(directory: string, sentinel: string) {
	for (const entry of readdirSync(directory, {withFileTypes: true})) {
		const file = path.join(directory, entry.name);
		if (entry.isDirectory()) scanProfile(file, sentinel);
		else if (entry.isFile()) assertPrivateBytes(file, sentinel);
	}
}

async function withProject(
	mode: string,
	run: (capture: Capture, folder: string) => Promise<void>,
	options: {
		edits?: readonly FixtureEdit[];
		linuxPasswordStore?: 'system' | 'basic';
		privateText?: string;
	} = {},
) {
	const capture = await launchCapture(options);
	const folder = capture.project('composer-fixture', mode);
	try {
		await capture.openProject(folder);
		// The standalone thread shown first has an enabled message box too, so wait for the project itself.
		await expect(
			capture.page.locator('button.project-switch'),
		).toHaveAccessibleDescription(folder);
		await expect(message(capture.page)).toBeEnabled();
		await run(capture, folder);
	} finally {
		await capture.app.close();
		try {
			if (options.privateText)
				scanProfile(path.join(capture.work, 'profile'), options.privateText);
		} finally {
			rmSync(capture.work, {recursive: true, force: true});
		}
	}
}

async function checkDiagnostics(capture: Capture, sentinel: string) {
	const snapshot = await capture.page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		if (!ui.ok || !ui.value.activeProjectId) throw new Error('Missing project');
		const result = await desktop.getDiagnostics({
			projectId: ui.value.activeProjectId,
		});
		if (!result.ok) throw new Error(result.error.code);
		return result.value;
	});
	expect(snapshot.lines.length).toBeGreaterThan(0);
	expect(JSON.stringify(snapshot)).not.toContain(sentinel);

	const destination = path.join(capture.work, 'fixture-diagnostics.txt');
	await capture.app.evaluate(({dialog}, filePath) => {
		dialog.showSaveDialog = (async () => ({
			canceled: false,
			filePath,
		})) as typeof dialog.showSaveDialog;
	}, destination);
	const exported = await capture.page.evaluate(
		request =>
			(window as unknown as {desktop: DesktopApi}).desktop.exportDiagnostics(
				request,
			),
		{projectId: snapshot.projectId, snapshotId: snapshot.id},
	);
	expect(exported).toEqual({ok: true, value: {status: 'exported'}});
	expect(readFileSync(destination, 'utf8')).toBe(snapshot.lines.join('\n'));
	assertPrivateBytes(destination, sentinel);
}

test('CHAT-17 a replaceable follow-up waits for approval and sends once after natural completion', async () => {
	await withProject('ok', async ({page}) => {
		await enter(page, 'First fixture turn');
		await showDraft(page);
		await message(page).fill('Unsent fixture draft during approval');
		await message(page).press(stashChord);
		await expect(message(page)).toHaveValue('');
		await expect(chip(page)).toHaveCount(0);
		await message(page).press(stashChord);
		await expect(message(page)).toHaveValue(
			'Unsent fixture draft during approval',
		);
		await expect(stashControl(page)).toHaveCount(0);
		await message(page).fill('');
		await message(page).press('Enter');
		await expect(chip(page)).toHaveCount(0);

		const removed = 'Remove this fixture follow-up';
		await enter(page, removed);
		await armed(page, removed);
		await chip(page)
			.getByRole('button', {name: 'remove queued follow-up', exact: true})
			.click();
		await expect(chip(page)).toHaveCount(0);

		const replaced = 'Replace this fixture follow-up';
		const followUp = 'Send this fixture follow-up once';
		await enter(page, replaced);
		await armed(page, replaced);
		await message(page).fill(followUp);
		await page
			.getByRole('button', {name: 'replace follow-up', exact: true})
			.click();
		await armed(page, followUp);
		await expect(chip(page)).not.toContainText(replaced);
		await expect(userMessages(page, followUp)).toHaveCount(0);
		await expect(allow(page)).toBeVisible();
		await expect(cancel(page)).toBeVisible();

		for (const theme of ['dark', 'light'] as const) {
			await setTheme(page, theme);
			expect(await visibleTextContrast(page, theme)).toEqual([]);
		}
		const draft = 'Keep this separate fixture draft';
		await message(page).fill(draft);
		await approve(page);
		await expect(userMessages(page, followUp)).toHaveCount(1);
		await showDraft(page);
		await expect(chip(page)).toHaveCount(0);
		await expect(message(page)).toHaveValue(draft);

		// The second turn reaches its own approval before it can complete.
		await approve(page);
		await expect(turnEnded(page)).toBeVisible();
		await expect(cancel(page)).toHaveCount(0);
		await expect(userMessages(page, followUp)).toHaveCount(1);
		await expect(userMessages(page, replaced)).toHaveCount(0);
		await expect(userMessages(page, removed)).toHaveCount(0);
		await expect(message(page)).toHaveValue(draft);
	});
});

test('CHAT-17 SEC-07 renderer reload holds the follow-up and full quit discards it', async () => {
	const sentinel = 'FOLLOW_UP_70_RELOAD_FIXTURE_NEVER_PERSIST';
	await withProject(
		'ok',
		async (capture, folder) => {
			const {page} = capture;
			await enter(page, 'Fixture turn before renderer reload');
			await showDraft(page);
			await enter(page, sentinel);
			await armed(page, sentinel);

			await openSeededProject(page, folder);
			await held(page, sentinel);
			const profile = path.join(capture.work, 'profile');
			assertPrivateBytes(path.join(profile, 'desktop.sqlite'), sentinel);
			for (const file of readdirSync(profile).filter(name =>
				name.startsWith('desktop.sqlite-'),
			)) {
				assertPrivateBytes(path.join(profile, file), sentinel);
			}
			await checkDiagnostics(capture, sentinel);

			await sendQueued(page).click();
			await expect(userMessages(page, sentinel)).toHaveCount(1);
			await expect(chip(page)).toHaveCount(0);

			const discarded = 'FOLLOW_UP_70_QUIT_FIXTURE_NEVER_PERSIST';
			await showDraft(page);
			await enter(page, discarded);
			await armed(page, discarded);
			await capture.restart();
			await openSeededProject(capture.page, folder, async () => {});
			await expect(message(capture.page)).toBeEnabled();
			await expect(chip(capture.page)).toHaveCount(0);
			await expect(userMessages(capture.page, discarded)).toHaveCount(0);
		},
		{privateText: sentinel},
	);
});

async function stashPreviews(page: Page, scope: ThreadRequest) {
	return page.evaluate(async request => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const result = await desktop.composer.get(request);
		if (!result.ok) throw new Error(result.error.code);
		return result.value.stashes.map(stash => stash.preview);
	}, scope);
}

test('#73 SEC-07 draft stashes survive reload and are discarded on quit', async () => {
	const sentinel = 'STASH_73_FIXTURE_NEVER_PERSIST';
	await withProject(
		'ok',
		async (capture, folder) => {
			const {page} = capture;
			const connected = await page.evaluate(() =>
				(window as unknown as {desktop: DesktopApi}).desktop.connectNanocoder(),
			);
			expect(connected.ok && connected.value.status).toBe('connected');
			await showDraftInRail(page);
			await message(page).fill(sentinel);
			await message(page).press(stashChord);
			await expect(message(page)).toHaveValue('');
			await expect(chip(page)).toHaveCount(0);
			const scope = await page.evaluate(async () => {
				const {desktop} = window as unknown as {desktop: DesktopApi};
				const ui = await desktop.getUiState({});
				if (!ui.ok || !ui.value.activeProjectId || !ui.value.activeThreadId)
					throw new Error('Missing active fixture thread');
				return {
					projectId: ui.value.activeProjectId,
					threadId: ui.value.activeThreadId,
				};
			});
			const openThread = (targetPage: Page) =>
				targetPage
					.locator(`[data-thread-id="${scope.threadId}"] .thread-open`)
					.click();
			await checkDiagnostics(capture, sentinel);
			await openSeededProject(page, folder);
			expect(await stashPreviews(page, scope)).toEqual([sentinel]);
			await openThread(page);
			await expect(message(page)).toBeEnabled();
			await expect(stashControl(page)).toBeEnabled();
			await message(page).press(stashChord);
			await expect(message(page)).toHaveValue(sentinel);
			await expect(stashControl(page)).toHaveCount(0);
			await message(page).press(stashChord);
			await expect(message(page)).toHaveValue('');
			expect(await stashPreviews(page, scope)).toEqual([sentinel]);
			const profile = path.join(capture.work, 'profile');
			for (const name of readdirSync(profile).filter(name =>
				name.startsWith('desktop.sqlite'),
			)) {
				assertPrivateBytes(path.join(profile, name), sentinel);
			}

			await capture.restart();
			await openSeededProject(capture.page, folder, async () => {});
			const {page: restarted} = capture;
			expect(await stashPreviews(restarted, scope)).toEqual([]);
			await openThread(restarted);
			await expect(message(restarted)).toBeEnabled();
			await message(restarted).press(stashChord);
			await expect(message(restarted)).toHaveValue('');
			await expect(userMessages(restarted, sentinel)).toHaveCount(0);
		},
		{privateText: sentinel},
	);
});

const savePrompts: FixtureEdit = {
	from: "if (mode === 'files' || mode === 'files-timeline')",
	to: `if (mode === 'composer-replay') {
		const file = '.fake-prompts-' + sessionId + '.jsonl';
		const [typed, ...attachments] = params.prompt;
		const toolCallId = typed.text === 'Please read notes.txt' ? 'saved-read-tool' : undefined;
		const extra = attachments.map(block => block.type === 'resource_link'
			? 'attached: ' + block.name + '\\n' + readFileSync(fileURLToPath(block.uri), 'utf8')
			: block.text);
		const text = [typed.text, ...extra].join('\\n');
		appendFileSync(file, JSON.stringify({text, toolCallId}) + '\\n');
		return filesFixture(id, {...params, fixtureToolCallId: toolCallId});
	}
	if (mode === 'files' || mode === 'files-timeline')`,
};

const stableToolCall: FixtureEdit = {
	from: 'toolCallId: `read-${Date.now()}`,',
	to: 'toolCallId: params.fixtureToolCallId ?? `read-${Date.now()}`,',
};

const replayPrompts: FixtureEdit = {
	from: "if (mode === 'replay-foreign')",
	to: `if (mode === 'composer-replay') {
		const file = '.fake-prompts-' + sessionId + '.jsonl';
		if (existsSync(file)) {
			const lines = readFileSync(file, 'utf8').trim().split('\\n');
			const first = existsSync('.fake-clear-prefix') ? 1 : 0;
			for (const line of lines.slice(first)) {
				const {text, toolCallId} = JSON.parse(line);
				update({
					sessionUpdate: 'user_message_chunk',
					content: {type: 'text', text},
				});
				if (toolCallId) update({
					sessionUpdate: 'tool_call',
					toolCallId,
					title: 'read_file',
					status: 'completed',
				});
				say(sessionId, 'Fixture response.');
			}
		}
		send({id, result: {modes: modeState(), ...disabledEcho(params)}});
		return;
	}
	if (mode === 'replay-foreign')`,
};

test('CHAT-08 CHAT-16 recall after prefix removal requires a surviving tool anchor for each prompt', async () => {
	await withProject(
		'composer-replay',
		async (capture, folder) => {
			const cleared = 'Review the old fixture context';
			const first = 'Review the fixture export';
			const second = 'Please read notes.txt';
			const attached = 'Check the attached fixture notes';
			const fileName = 'notes.txt';
			const fileContent = 'Synthetic attachment contents';
			writeFileSync(path.join(folder, fileName), fileContent);
			const {page} = capture;
			for (const prompt of [cleared, first, second]) {
				await enter(page, prompt);
				await expect(userMessages(page, prompt)).toHaveCount(1);
				await expect(turnEnded(page)).toBeVisible();
			}

			await openWorkbenchTab(page, 'files');
			await page.getByRole('treeitem', {name: fileName}).click();
			await page
				.getByRole('button', {name: 'attach to chat', exact: true})
				.click();
			await expect(
				page.getByRole('button', {name: 'remove notes.txt', exact: true}),
			).toBeVisible();
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue('');
			await enter(page, attached);
			await expect(userMessages(page, attached)).toHaveCount(1);
			await expect(
				page
					.getByRole('list', {name: 'Attachments', exact: true})
					.getByText('notes.txt', {exact: true}),
			).toBeVisible();
			await expect(
				page
					.getByRole('list', {name: 'conversation', exact: true})
					.getByText('read notes.txt: ' + fileContent),
			).toBeVisible();
			await expect(turnEnded(page)).toBeVisible();

			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue(attached);
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue(second);
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue(first);
			await message(page).press('ArrowDown');
			await expect(message(page)).toHaveValue(second);
			await message(page).press('ArrowDown');
			await expect(message(page)).toHaveValue(attached);
			await message(page).press('ArrowDown');
			await expect(message(page)).toHaveValue('');
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue(attached);
			await message(page).press('End');
			await message(page).press('Space');
			await message(page).press('Backspace');
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue(attached);

			await message(page).fill('');
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue(attached);
			await page.getByRole('button', {name: 'new thread', exact: true}).click();
			await expect(message(page)).toHaveValue('');
			await message(page).press('ArrowUp');
			await expect(message(page)).toHaveValue('');
			await page
				.locator('.thread-row[data-selected="false"] .thread-open')
				.click();
			await expect(message(page)).toHaveValue(attached);
			await message(page).press('ArrowDown');
			await expect(message(page)).toHaveValue(attached);

			const encryptedKey = path.join(
				capture.work,
				'profile',
				'prompt-recall.key',
			);
			expect(readFileSync(encryptedKey).length).toBeGreaterThan(32);
			writeFileSync(path.join(folder, '.fake-clear-prefix'), '');
			await capture.restart();
			await openSeededProject(capture.page, folder, async () => {});
			await capture.page
				.getByRole('region', {name: 'project threads'})
				.getByRole('button', {name: /^Review the old fixture context/})
				.click();
			await expect(userMessages(capture.page, first)).toHaveCount(1);
			await expect(userMessages(capture.page, cleared)).toHaveCount(0);
			await expect(
				capture.page
					.getByRole('list', {name: 'conversation', exact: true})
					.getByText(fileContent),
			).toBeVisible();
			await expect(message(capture.page)).toBeEnabled();
			await message(capture.page).press('ArrowUp');
			await expect(message(capture.page)).toHaveValue(second);
			await message(capture.page).press('ArrowUp');
			await expect(message(capture.page)).toHaveValue(second);
		},
		{
			edits: [savePrompts, stableToolCall, replayPrompts],
			linuxPasswordStore: 'system',
		},
	);
});
