import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {expect, type Page, test} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {MAX_PROMPT_LENGTH, type ThreadRequest} from '@/shared/ipc';
import {activeThreadId, showDraftInRail} from './qa/rail-draft';
import {openSeededProject} from './qa/seeded-project';
import {turnCancelled, turnEnded} from './qa/turn-state';
import {
	type Capture,
	type FixtureEdit,
	launchCapture,
	setTheme,
	setWidth,
} from './qa/ui-capture/harness';
import {MODEL_EDITS} from './qa/ui-capture/state-conversation';
import {visibleTextContrast} from './qa/ui-contrast';
import {openWorkbenchTab, workbenchToggle} from './qa/workbench';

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

test('CHAT-17 side chat explains the project turn lock and keeps the draft until sent', async () => {
	await withProject('wait-for-cancel', async ({page}) => {
		await enter(page, 'Review the dashboard layout');
		await expect(cancel(page)).toBeEnabled();
		await workbenchToggle(page).click();
		await page.locator('.launch-actions').getByText('Side chat').click();
		const side = page.locator('.side-chat');
		const input = side.getByRole('textbox', {name: 'Side chat message'});
		const send = side.getByRole('button', {name: 'Send side chat'});
		const stop = side.getByRole('button', {name: 'Stop side chat'});
		const hint = side.locator('.composer-hint-row');
		const draft = 'Compare the chart colours';
		const reason =
			'Another turn is running in this project. You can send when it ends.';
		await input.fill(draft);
		await expect(send).toBeDisabled();
		await expect(hint).toHaveText(reason);
		await expect(hint).toBeVisible();
		await expect(send).toHaveAccessibleDescription(reason);
		await expect(input).toHaveAccessibleDescription(/Another turn is running/);
		await input.press('Enter');
		await expect(input).toHaveValue(draft);
		await expect(userMessages(page, draft)).toHaveCount(0);
		await message(page).fill('Keep this in the main chat');
		await expect(
			page.getByRole('button', {name: 'queue follow-up'}),
		).toBeEnabled();
		await cancel(page).click();
		await expect(send).toBeEnabled();
		await expect(side.getByText(reason)).toHaveCount(0);
		await expect(input).toHaveValue(draft);
		await send.click();
		await expect(stop).toBeEnabled();
		await expect(side.getByText(reason)).toHaveCount(0);
		await expect(userMessages(page, draft)).toHaveCount(1);
		await expect(input).toHaveValue('');
		await stop.click();
		await expect(send).toBeDisabled();
		await expect(hint).toHaveCount(0);
		await expect(message(page)).toHaveValue('Keep this in the main chat');
	});
});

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

test('CHAT-17 a short docked window shows the queued turn controls before focus', async () => {
	await withProject(
		'wait-for-cancel',
		async ({page}) => {
			await enter(page, 'Check the fixture layout');
			await expect(
				page.getByText('Working on it.', {exact: true}),
			).toBeVisible();
			await expect(
				page.getByRole('combobox', {name: /model for/}),
			).toContainText('qwen3-coder:30b');
			await enter(page, 'First line\nSecond line\nThird line');
			await expect(chip(page)).toHaveAttribute('data-status', 'armed');
			await message(page).fill('Separate draft');
			await page.setViewportSize({width: 640, height: 480});
			await openWorkbenchTab(page, 'terminal');
			await expect(
				page.getByRole('region', {name: 'your project terminal'}),
			).toBeVisible();
			await expect(message(page)).toBeHidden();
			await page.getByRole('button', {name: 'close terminal panel'}).click();
			await expect(message(page)).toHaveValue('Separate draft');
			await expect(cancel(page)).toBeInViewport({ratio: 1});
			await expect(
				page.getByRole('button', {name: 'replace follow-up', exact: true}),
			).toBeInViewport({ratio: 1});
		},
		{edits: MODEL_EDITS},
	);
});

test('CHAT-17 cancellation holds a follow-up until explicitly sent', async () => {
	await withProject('ok', async ({page}) => {
		const followUp = 'Hold this fixture follow-up after cancellation';
		const draft = 'Keep this unsent fixture draft';
		await enter(page, 'Cancel this fixture turn');
		await showDraft(page);
		await enter(page, followUp);
		await armed(page, followUp);
		await message(page).fill(draft);
		await cancel(page).click();
		await expect(turnCancelled(page)).toBeVisible();
		await held(page, followUp);
		await expect(message(page)).toHaveValue(draft);
		await expect(message(page)).toHaveAccessibleDescription(
			/^follow-up held above for explicit send /,
		);

		await setWidth(page, 640);
		for (const theme of ['dark', 'light'] as const) {
			await setTheme(page, theme);
			await expect(sendQueued(page)).toBeInViewport({ratio: 1});
			await expect(message(page)).toBeInViewport({ratio: 1});
			expect(await visibleTextContrast(page, theme)).toEqual([]);
		}
		await chip(page)
			.getByRole('button', {name: 'remove queued follow-up'})
			.focus();
		await page.keyboard.press('Tab');
		await expect(sendQueued(page)).toBeFocused();
		await expect(sendQueued(page)).toHaveCSS('outline-width', '2px');
		await page.keyboard.press('Enter');
		await expect(userMessages(page, followUp)).toHaveCount(1);
		await expect(chip(page)).toHaveCount(0);
		await approve(page);
		await expect(turnEnded(page)).toBeVisible();
		await expect(userMessages(page, followUp)).toHaveCount(1);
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

test('#73 choose a stashed draft by keyboard without sending or changing attachments', async () => {
	await withProject('files', async ({page}, folder) => {
		const draft = message(page);
		const older = '  Earlier fixture draft\nSecond line  ';
		const newer =
			'Later fixture draft with a wide first line to exercise the restore list';
		const file = 'notes.txt';
		writeFileSync(path.join(folder, file), 'Synthetic notes');
		await openWorkbenchTab(page, 'files');
		await page.getByRole('treeitem', {name: file}).click();
		await page
			.getByRole('button', {name: 'attach to chat', exact: true})
			.click();
		const removeFile = page.getByRole('button', {
			name: 'remove notes.txt',
			exact: true,
		});
		for (const text of [older, newer]) {
			await draft.fill(text);
			await draft.press(stashChord);
			await expect(draft).toHaveValue('');
		}
		await expect(removeFile).toBeVisible();
		await removeFile.click();
		await workbenchToggle(page).click();

		const originalId = await (await showDraftInRail(page)).getAttribute(
			'data-thread-id',
		);
		expect(originalId).toBeTruthy();
		await page.getByRole('button', {name: 'new thread', exact: true}).click();
		await expect.poll(() => activeThreadId(page)).not.toBe(originalId);
		await draft.press(stashChord);
		await expect(draft).toHaveValue('');
		await page.locator(`[data-thread-id="${originalId}"] .thread-open`).click();

		await page.setViewportSize({width: 860, height: 560});
		const menu = page
			.getByRole('listbox')
			.filter({has: page.getByRole('option', {name: newer})});
		await page
			.getByRole('button', {name: 'command palette', exact: true})
			.click();
		await page.keyboard.press(stashChord);
		await expect(page.getByRole('dialog')).toBeVisible();
		await expect(menu).toHaveCount(0);
		await page.keyboard.press('Escape');
		await draft.press(stashChord);
		await expect(menu.getByRole('option')).toHaveText([
			newer,
			/Earlier fixture draft/,
		]);
		await expect(menu).toBeInViewport({ratio: 1});
		await page.keyboard.press('Escape');
		await expect(menu).toHaveCount(0);
		await expect(draft).toBeFocused();
		await draft.press(stashChord);
		await expect(menu).toBeVisible();
		await page.keyboard.press('End');
		await page.keyboard.press('Enter');
		await expect(draft).toHaveValue(older);
		await expect(stashControl(page)).toHaveText('1 stashed draft');
		await expect(stashControl(page)).toBeEnabled();
		await expect(draft).toBeFocused();
		await expect(removeFile).toHaveCount(0);
		await draft.fill('');
		await draft.press(stashChord);
		await expect(draft).toHaveValue(newer);
		await expect(stashControl(page)).toHaveCount(0);
		await expect(chip(page)).toHaveCount(0);
		await expect(page.locator('.gate-message-user')).toHaveCount(0);

		await draft.press(stashChord);
		await expect(draft).toHaveValue('');
		const whitespace = '  \n ';
		await draft.fill(whitespace);
		await draft.press(stashChord);
		await expect(draft).toHaveValue('');
		await draft.press(stashChord);
		await expect(
			page.getByRole('option', {name: 'whitespace-only draft'}),
		).toBeVisible();
		await page.keyboard.press('Home');
		await page.keyboard.press('Enter');
		await expect(draft).toHaveValue(whitespace);
		await expect(stashControl(page)).toHaveText('1 stashed draft');
		await expect(stashControl(page)).toBeEnabled();

		const oversized = 'x'.repeat(MAX_PROMPT_LENGTH + 1);
		await draft.fill(oversized);
		await draft.press(stashChord);
		await expect(draft).toHaveValue(oversized);
		await expect(page.getByRole('alert')).toContainText(
			/limit|characters|too long/i,
		);
	});
});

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

const finishOnMarker: FixtureEdit = {
	from: 'async function runTurn(id, params) {\n\tconst {sessionId} = params;',
	to: `async function runTurn(id, params) {
	const {sessionId} = params;
	if (mode === 'composer-turn-gate') {
		say(sessionId, 'Waiting for the fixture to complete.');
		await new Promise(resolve => {
			const release = () => {
				if (!existsSync('.fake-composer-release')) return;
				watcher.close();
				cancellations.delete(sessionId);
				resolve();
			};
			const watcher = watch('.', {persistent: false}, release);
			cancellations.set(sessionId, () => {
				watcher.close();
				cancellations.delete(sessionId);
				resolve();
			});
			release();
		});
		send({id, result: {stopReason: existsSync('.fake-composer-release') ? 'end_turn' : 'cancelled'}});
		return;
	}`,
};

test('CHAT-17 switching threads hides the queue and preserves project busy handling', async () => {
	await withProject(
		'composer-turn-gate',
		async ({page}, folder) => {
			const otherThread = page.locator(
				'.thread-row[data-selected="false"] .thread-open',
			);
			const firstDraft = 'Draft belonging to the other fixture thread';
			await showDraftInRail(page);
			await message(page).fill(firstDraft);
			await page.getByRole('button', {name: 'new thread', exact: true}).click();
			await expect(message(page)).toHaveValue('');
			const followUp = 'Keep this follow-up on its fixture thread';
			await enter(page, 'Run this fixture turn while switching threads');
			await expect(
				page.getByText('Waiting for the fixture to complete.'),
			).toBeVisible();
			await enter(page, followUp);
			await armed(page, followUp);

			await otherThread.click();
			await expect(chip(page)).toHaveCount(0);
			await expect(message(page)).toHaveValue(firstDraft);
			await expect(
				page.getByRole('button', {name: 'send', exact: true}),
			).toBeDisabled();
			await expect(message(page)).toHaveAccessibleDescription(
				/another thread is running/,
			);

			writeFileSync(path.join(folder, '.fake-composer-release'), '');
			await expect(otherThread).toHaveAttribute('aria-label', /ready/i);
			await otherThread.click();
			await held(page, followUp);
			await sendQueued(page).click();
			await expect(turnEnded(page)).toBeVisible();
			await expect(userMessages(page, followUp)).toHaveCount(1);
			await expect(chip(page)).toHaveCount(0);
		},
		{edits: [finishOnMarker]},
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

test('CHAT-05 CHAT-08 a restart keeps the first prompt time and each answer time beside Copy', async () => {
	await withProject(
		'composer-replay',
		async (capture, folder) => {
			const clocks = (page: Page) =>
				page.locator(
					'.stream-day-label time, .gate-message-agent .stream-message-actions time:has(+ button[aria-label="copy text"])',
				);
			const values = (page: Page) =>
				clocks(page).evaluateAll(nodes =>
					nodes.map(node => node.getAttribute('datetime')),
				);
			const {page} = capture;
			for (const prompt of ['Review the build', 'Review the tests']) {
				await enter(page, prompt);
				await expect(userMessages(page, prompt)).toHaveCount(1);
				await expect(turnEnded(page)).toBeVisible();
			}
			const heading = page.locator('.stream-day-label');
			await expect(heading).toBeVisible();
			const label = await heading.innerText();
			await expect(clocks(page)).toHaveCount(3);
			const before = await values(page);
			await capture.restart();
			await openSeededProject(capture.page, folder, async () => {});
			await capture.page
				.getByRole('region', {name: 'project threads'})
				.getByRole('button', {name: /^Review the build/})
				.click();
			await expect(capture.page.locator('.gate-message-agent')).toHaveCount(2);
			await expect(capture.page.locator('.stream-day-label')).toHaveText(label);
			await expect(clocks(capture.page)).toHaveCount(3);
			expect(await values(capture.page)).toEqual(before);
			for (const time of await clocks(capture.page).all())
				await expect(time).toBeVisible();
		},
		{edits: [savePrompts, replayPrompts]},
	);
});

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

test('CHAT-08 CHAT-16 Linux basic storage preserves replay and live recall without persisting a key', async () => {
	test.skip(process.platform !== 'linux', 'basic_text is a Linux backend');
	await withProject(
		'composer-replay',
		async (capture, folder) => {
			const prompt = 'Review the fixture without a keyring';
			const encryptedKey = path.join(
				capture.work,
				'profile',
				'prompt-recall.key',
			);
			const backend = await capture.app.evaluate(({safeStorage}) =>
				safeStorage.getSelectedStorageBackend(),
			);
			expect(backend).toBe('basic_text');
			await enter(capture.page, prompt);
			await expect(turnEnded(capture.page)).toBeVisible();
			await message(capture.page).press('ArrowUp');
			await expect(message(capture.page)).toHaveValue(prompt);
			expect(existsSync(encryptedKey)).toBe(false);

			await capture.restart();
			await openSeededProject(capture.page, folder, async () => {});
			await capture.page
				.getByRole('region', {name: 'project threads'})
				.getByRole('button', {name: /^Review the fixture without a keyring/})
				.click();
			await expect(userMessages(capture.page, prompt)).toHaveCount(1);
			await expect(message(capture.page)).toBeEnabled();
			await message(capture.page).press('ArrowUp');
			await expect(message(capture.page)).toHaveValue('');
			expect(existsSync(encryptedKey)).toBe(false);
		},
		{edits: [savePrompts, replayPrompts], linuxPasswordStore: 'basic'},
	);
});
const holdFilesTurn: FixtureEdit = {
	from: 'async function filesFixture(id, params) {\n\tconst {sessionId} = params;',
	to: `async function filesFixture(id, params) {
	const {sessionId} = params;
	if (existsSync('.fake-hold-turn')) {
		say(sessionId, 'Working on fixture turn.\\n');
		let cancelled = false;
		await new Promise(resolve => {
			let done = false;
			let watcher;
			const finish = () => {
				if (done) return;
				done = true;
				watcher?.close();
				cancellations.delete(sessionId);
				resolve();
			};
			cancellations.set(sessionId, () => {
				cancelled = true;
				finish();
			});
			watcher = watch('.', {persistent: false}, () => {
				if (existsSync('.fake-release-turn')) finish();
			});
			if (existsSync('.fake-release-turn')) finish();
		});
		if (cancelled) {
			send({id, result: {stopReason: 'cancelled'}});
			return;
		}
	}`,
};

test('CHAT-16 CHAT-17 attachments added during a turn survive completion and cancellation and stay off queued follow-ups', async () => {
	await withProject(
		'files',
		async ({page}, folder) => {
			writeFileSync(
				path.join(folder, 'notes.txt'),
				'draft attachment fixture\n',
			);
			writeFileSync(path.join(folder, 'extra.txt'), 'second draft file\n');
			const hold = path.join(folder, '.fake-hold-turn');
			const release = path.join(folder, '.fake-release-turn');
			const conversation = page.getByRole('list', {
				name: 'conversation',
				exact: true,
			});
			const attachments = () =>
				page.getByRole('list', {
					name: 'attached to your next message',
					exact: true,
				});
			const fileItem = (name: string) =>
				page
					.getByRole('tree', {name: 'project files'})
					.getByRole('treeitem', {name});

			await openWorkbenchTab(page, 'files');
			await expect(fileItem('notes.txt')).toBeVisible();

			writeFileSync(hold, '1');
			await enter(page, 'First text turn');
			await expect(userMessages(page, 'First text turn')).toHaveCount(1);
			await expect(
				conversation.getByText('Working on fixture turn.'),
			).toHaveCount(1);
			await expect(cancel(page)).toBeEnabled();
			await fileItem('notes.txt').focus();
			await page.keyboard.press('Shift+Enter');
			await expect(attachments().getByText('notes.txt')).toBeVisible();

			writeFileSync(release, '1');
			await expect(conversation.getByText('files fixture done')).toHaveCount(1);
			await expect(cancel(page)).toHaveCount(0);
			await expect(attachments().getByText('notes.txt')).toBeVisible();
			await expect(conversation.getByText(/read notes\.txt:/)).toHaveCount(0);

			rmSync(release, {force: true});
			await enter(page, 'Send notes once');
			await expect(userMessages(page, 'Send notes once')).toHaveCount(1);
			await expect(
				conversation.getByText('Working on fixture turn.'),
			).toHaveCount(2);
			await expect(cancel(page)).toBeEnabled();
			await fileItem('extra.txt').focus();
			await page.keyboard.press('Shift+Enter');
			await expect(attachments().getByText('extra.txt')).toBeVisible();
			await enter(page, 'Queued follow-up stays text-only');
			await armed(page, 'Queued follow-up stays text-only');

			rmSync(hold, {force: true});
			writeFileSync(release, '1');
			await expect(
				conversation.getByText('read notes.txt: draft attachment fixture'),
			).toHaveCount(1);
			await expect(
				userMessages(page, 'Queued follow-up stays text-only'),
			).toHaveCount(1);
			await expect(conversation.getByText('files fixture done')).toHaveCount(3);
			await expect(cancel(page)).toHaveCount(0);
			const followUpRow = page
				.locator('.gate-message-user')
				.filter({hasText: 'Queued follow-up stays text-only'});
			await expect(
				followUpRow.getByRole('list', {name: 'Attachments', exact: true}),
			).toHaveCount(0);
			await expect(conversation.getByText(/read extra\.txt:/)).toHaveCount(0);
			await expect(attachments().getByText('notes.txt')).toHaveCount(0);
			await expect(attachments().getByText('extra.txt')).toBeVisible();

			await enter(page, 'Send extra once');
			await expect(
				conversation.getByText('read extra.txt: second draft file'),
			).toHaveCount(1);
			await expect(attachments()).toHaveCount(0);

			rmSync(release, {force: true});
			writeFileSync(hold, '1');
			await page.getByRole('button', {name: 'new thread', exact: true}).click();
			await expect(message(page)).toBeFocused();
			await enter(page, 'Turn to cancel');
			await expect(userMessages(page, 'Turn to cancel')).toHaveCount(1);
			await expect(
				conversation.getByText('Working on fixture turn.'),
			).toHaveCount(1);
			await expect(cancel(page)).toBeEnabled();
			await fileItem('notes.txt').focus();
			await page.keyboard.press('Shift+Enter');
			await expect(attachments().getByText('notes.txt')).toBeVisible();
			await cancel(page).click();
			await expect(turnCancelled(page)).toBeVisible();
			await expect(attachments().getByText('notes.txt')).toBeVisible();
			await expect(conversation.getByText(/read notes\.txt:/)).toHaveCount(0);
		},
		{edits: [holdFilesTurn]},
	);
});

test('CHAT-05 Side chat shows and copies the entire numeric answer at both widths', async () => {
	await withProject('echo-text', async ({app, page}) => {
		await app.evaluate(({clipboard}) => {
			clipboard.writeText = async text => {
				Reflect.set(globalThis, 'fixtureClipboard', text);
			};
		});
		await workbenchToggle(page).click();
		await page.locator('.launch-actions').getByText('Side chat').click();
		const side = page.locator('.side-chat');
		const input = side.getByRole('textbox', {name: 'Side chat message'});
		for (const value of ['105.', '120.']) {
			await input.fill(value);
			await input.press('Enter');
			const reply = side.locator('.gate-message-agent').last();
			await expect(reply.locator('.stream-markdown p')).toHaveText(value);
			const copy = reply.getByRole('button', {name: 'copy text'});
			await copy.click();
			await expect(copy.locator('.lucide-check')).toHaveCount(1);
			await expect(page.locator('.overlay-toast')).toHaveCount(0);
			await expect
				.poll(() =>
					app.evaluate(() => Reflect.get(globalThis, 'fixtureClipboard')),
				)
				.toBe(value);
			if (value === '105.')
				await page.getByRole('button', {name: 'full screen panel'}).click();
		}
	});
});

test('CHAT-05 multiple response parts have one final Copy with the whole Markdown answer', async () => {
	const parts = ['**First part**', 'Second part.'];
	await withProject(
		'echo-text',
		async ({page, app}) => {
			await app.evaluate(({clipboard}) => {
				clipboard.writeText = async text => {
					Reflect.set(globalThis, 'copiedAnswer', text);
				};
			});
			const chat = page.locator('.shell-chat-column');
			for (let count = 1; count <= 2; count++) {
				await enter(page, 'Check the answer ' + count);
				const buttons = chat.locator(
					'.gate-message-agent .stream-message-actions button',
				);
				await expect(buttons).toHaveCount(count);
				await buttons.last().click();
				await expect(buttons.last().locator('.lucide-check')).toHaveCount(1);
				expect(
					await app.evaluate(() => Reflect.get(globalThis, 'copiedAnswer')),
				).toBe(parts.join('\n\n'));
			}
		},
		{
			edits: [
				{
					from: 'say(sessionId, params.prompt[0].text);',
					to: `for(const [index,text] of ${JSON.stringify(parts)}.entries()) notify('session/update', {sessionId,update:{sessionUpdate:'agent_message_chunk',messageId:params.prompt[0].text+index,content:{type:'text',text}}});`,
				},
			],
		},
	);
});

test('CHAT-05 FILE-08 failed reads wrap in place and offer review before attachment', async () => {
	await withProject('read-error', async ({page, app}, folder) => {
		await app.evaluate(({clipboard}) => {
			clipboard.writeText = async text => {
				Reflect.set(globalThis, 'fixtureClipboard', text);
			};
		});
		writeFileSync(path.join(folder, 'README.md'), '# Example');
		await enter(page, 'Inspect the README');
		const detail = page.locator('.stream-tool-details');
		await expect(detail.getByText(/Cell range arguments/)).toBeVisible();
		await detail.locator('summary').click();
		const snippets = detail.locator('pre');
		await expect(snippets).toHaveCount(2);
		for (const snippet of await snippets.all()) {
			await expect(snippet).toBeVisible();
			expect(
				await snippet.evaluate(node => node.scrollWidth - node.clientWidth),
			).toBe(0);
		}
		const copy = detail.getByRole('button', {name: 'copy output'});
		await copy.click();
		await expect(copy.locator('.lucide-check')).toHaveCount(1);
		expect(
			await app.evaluate(() => Reflect.get(globalThis, 'fixtureClipboard')),
		).toBe(await snippets.first().textContent());
		await expect(page.locator('.overlay-toast')).toHaveCount(0);
		await page.getByRole('button', {name: 'Review README.md in Files'}).click();
		await expect(page.locator('.cm-content')).toHaveText('# Example');
		await expect(page.locator('.composer-chip')).toHaveCount(0);
		await page.getByRole('button', {name: 'attach to chat'}).click();
		await expect(page.locator('.composer-chip')).toContainText('README.md');
		await expect(message(page)).toHaveValue('');
	});
});

for (const side of [false, true]) {
	test(`CHAT-05 live activity follows reported steps in ${side ? 'side' : 'main'} chat`, async () => {
		await withProject('flow-steps', async ({page}, folder) => {
			const next = (step: string) =>
				writeFileSync(path.join(folder, '.fake-flow-' + step), '');
			if (side) {
				await workbenchToggle(page).click();
				await page.locator('.launch-actions').getByText('Side chat').click();
				const input = page.getByRole('textbox', {name: 'Side chat message'});
				await input.fill('Check the file preview tests');
				await input.press('Enter');
			} else await enter(page, 'Check the file preview tests');
			const chat = page.locator(side ? '.side-chat' : '.shell-chat-column');
			await page.emulateMedia({reducedMotion: 'no-preference'});
			const current = chat.locator('[data-live] .stream-action-text');
			const thought = chat.locator('.stream-reasoning');
			await expect(thought.locator('p')).toBeVisible();
			await expect(thought.locator('summary')).toHaveText('Thinking');
			await expect(current).toHaveCSS('animation-name', 'activity-sweep');
			const plan = chat.locator('.stream-plan');
			const disclosureButton = chat.locator('.stream-plan-details summary');
			await expect(plan).toBeHidden();
			await disclosureButton.press('Enter');
			await expect(plan).toBeVisible();
			const progress = chat.getByRole('progressbar', {name: 'Plan progress'});
			await expect(progress).toHaveAttribute('max', '3');
			await expect(progress).toHaveAttribute('value', '1');
			if (!side)
				await expect(
					page.locator('.shell-conversation-footer progress'),
				).toBeVisible();
			await expect(plan.locator('li')).toHaveCount(3);
			await expect(plan.locator('[aria-current="step"]')).toContainText(
				'Check the file preview',
			);
			await expect(plan).toHaveCSS('list-style-type', 'none');
			expect(
				await plan.evaluate(node => node.scrollWidth - node.clientWidth),
			).toBe(0);
			await disclosureButton.press('Space');
			await expect(plan).toBeHidden();
			next('read');
			await expect(thought.locator('p')).toBeHidden();
			const group = chat.locator('.stream-tool-group');
			const summary = group.locator(':scope > details > summary');
			await expect(summary).toHaveText('Read 3 files');
			const titles = group.locator('.stream-tool-name');
			await expect(titles.first()).toBeHidden();
			await summary.press('Enter');
			await expect(titles).toHaveText([
				'read_file: README.md',
				'read_file: package.json',
				'read_file: src/index.ts',
			]);
			await expect(titles.last()).toBeVisible();
			const heading = await summary.boundingBox();
			const firstRow = await titles.first().boundingBox();
			expect(
				heading && firstRow && firstRow.y >= heading.y + heading.height,
			).toBe(true);
			await summary.press('Space');
			await expect(titles.last()).toBeHidden();
			next('command');
			const command = chat.locator('.gate-message-tool').last();
			const footers = chat.locator(
				'.gate-message-agent .stream-message-actions',
			);
			await expect(command.locator('summary')).toContainText('Running');
			await expect(footers).toHaveCount(0);
			await expect(command.locator('summary svg')).toHaveClass(
				/lucide-square-terminal/,
			);
			await expect(command.locator('pre')).toBeHidden();
			await expect(command.locator('summary')).toHaveText(
				/Running pnpm test preview/,
				{useInnerText: true},
			);
			await expect(current).toHaveCSS('animation-name', 'activity-sweep');
			await page.emulateMedia({reducedMotion: 'reduce'});
			await expect(current).toHaveCSS('animation-name', 'none');
			await page.emulateMedia({
				reducedMotion: 'no-preference',
				forcedColors: 'active',
			});
			await expect(current).toHaveCSS('animation-name', 'none');
			await page.emulateMedia({forcedColors: 'none'});
			await command.locator('summary').press('Enter');
			await expect(command.locator('pre')).toContainText('pnpm test preview');
			next('compact');
			await expect(current).toHaveText('Compacting context');
			await expect(current).toHaveCSS('animation-name', 'activity-sweep');
			next('write');
			await expect(chat.locator('.gate-message-compaction')).toHaveText(
				'Context compacted',
			);
			await expect(current).toHaveCount(0);
			await expect(command.locator('summary')).toHaveText(
				/Ran pnpm test preview/,
				{useInnerText: true},
			);
			const writing = chat.locator('.stream-cursor');
			await expect(writing).toHaveText('All 12 preview tests passed.');
			const scroller = chat.locator('.side-chat-stream');
			if (side) {
				await page.setViewportSize({width: 1150, height: 440});
				await expect
					.poll(() =>
						scroller.evaluate(node => node.scrollHeight - node.clientHeight),
					)
					.toBeGreaterThan(80);
				await scroller.evaluate(node => {
					node.scrollTop = 0;
				});
				await expect(thought).toBeInViewport();
			}
			next('more');
			await expect(writing).toContainText('return to chat.');
			if (side) await expect(thought).toBeInViewport();
			await expect(chat.locator('.stream-work')).toHaveCount(0);
			next('finish');
			await expect(plan.locator('li[data-status="completed"]')).toHaveCount(3);
			await expect(plan.locator('[aria-current="step"]')).toHaveCount(0);
			await expect(writing).toHaveCount(0);
			await expect(chat.locator('.turn-activity')).toHaveCount(0);
			await expect(chat.locator('.gate-message-agent').last()).toContainText(
				'All 12 preview tests passed. The file stays open when you return to chat.',
			);
			await expect(footers).toHaveCount(1);
			const work = chat.locator('.stream-work > details');
			const disclosure = work.locator(':scope > summary');
			await expect(disclosure).toHaveText(/^Worked for (<1|\d+)s$/);
			await expect(work).not.toHaveAttribute('open');
			await expect(plan).toBeHidden();
			await expect(command).toBeHidden();
			await expect(chat.locator('.gate-message-agent').last()).toBeVisible();
			if (!side) await page.setViewportSize({width: 850, height: 485});
			const frame = () =>
				page.evaluate(
					() =>
						new Promise<void>(resolve =>
							requestAnimationFrame(() =>
								requestAnimationFrame(() => resolve()),
							),
						),
				);
			await frame();
			const before = await disclosure.boundingBox();
			await disclosure.press('Enter');
			await expect(plan).toBeVisible();
			await expect(work.locator('.stream-message-actions')).toHaveCount(0);
			await frame();
			expect((await disclosure.boundingBox())?.y).toBe(before?.y);
			await expect(disclosure).toBeInViewport();
			await disclosure.press('Space');
			await expect(plan).toBeHidden();
			if (side) return;
			await message(page).press(
				process.platform === 'darwin' ? 'Meta+f' : 'Control+f',
			);
			const find = page.getByRole('searchbox', {name: 'find in conversation'});
			await find.fill('Contents of package.json');
			await expect(
				group.locator('pre').filter({hasText: 'Contents of package.json'}),
			).toBeVisible();
			await find.fill('execute_bash');
			await expect(command.locator('summary')).toContainText('execute_bash', {
				useInnerText: true,
			});
		});
	});
}
