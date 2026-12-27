import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
	type ElectronApplication,
	expect,
	type Page,
	test,
} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {choose, expectValue} from './qa/dropdown';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {createDraftThread} from './qa/new-thread';
import {openProjectFolder} from './qa/open-folder';
import {turnEnded} from './qa/turn-state';

let work: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
	work = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-controls-ui-')),
	);
	const root = path.join(work, 'project');
	const cli = path.join(work, 'nanocoder', 'dist', 'cli.js');
	mkdirSync(path.dirname(cli), {recursive: true});
	mkdirSync(root);
	const {writeFileSync} = await import('node:fs');
	writeFileSync(
		path.join(work, 'nanocoder', 'package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	copyFileSync(
		'source/main/nanocoder/fixtures/fake-control-nanocoder.mjs',
		cli,
	);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
	await app.evaluate(({dialog}, root) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [root],
		})) as typeof dialog.showOpenDialog;
	}, root);
	await openProjectFolder(page, root);
});

test.afterEach(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

test('multiline composer keeps drafts, ignores IME Enter and changes mode/default without preparing a session (U.5 CHAT-04 CHAT-11)', async () => {
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('first line');
	await input.press('Shift+Enter');
	await input.pressSequentially('second line');
	await expect(input).toHaveValue('first line\nsecond line');
	await input.dispatchEvent('keydown', {
		key: 'Enter',
		isComposing: true,
		keyCode: 229,
	});
	await choose(
		page.getByRole('combobox', {name: 'mode for this thread', exact: true}),
		'plan',
	);
	await expectValue(
		page.getByRole('combobox', {name: 'mode for this thread', exact: true}),
		'plan',
	);
	await page
		.getByRole('button', {
			name: 'mode and project default details',
			exact: true,
		})
		.click();
	await page
		.getByRole('button', {name: "use as this project's default", exact: true})
		.click();
	await expect(
		page.getByText('project default: plan', {exact: false}),
	).toBeVisible();
	await expect(input).toHaveValue('first line\nsecond line');
	const snapshot = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		if (!ui.ok || !ui.value.activeProjectId || !ui.value.activeThreadId)
			throw new Error('fixture scope');
		return desktop.getThreadSnapshot({
			projectId: ui.value.activeProjectId,
			threadId: ui.value.activeThreadId,
		});
	});
	expect(snapshot.ok && snapshot.value.thread.nanocoderSessionId).toBeNull();
	await input.press('Enter');
	await expect(input).toHaveValue('');
	await expect(
		page.getByRole('combobox', {name: /model for this thread in project/}),
	).toBeEnabled();
});

test('CHAT-11: keyboard navigation crosses both mode groups without applying a choice', async () => {
	const mode = page.getByRole('combobox', {
		name: 'mode for this thread',
		exact: true,
	});
	await mode.press('ArrowDown');
	const permissions = page.getByRole('group', {name: 'Permissions'});
	const review = page.getByRole('group', {name: 'Review modes'});
	await expect(permissions.getByRole('option')).toHaveCount(3);
	await expect(review.getByRole('option')).toHaveCount(2);
	await page.keyboard.press('y');
	await expect(permissions.getByRole('option', {name: /^Yolo/})).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(review.getByRole('option', {name: /^Plan/})).toBeFocused();
	await page.keyboard.press('End');
	await expect(review.getByRole('option', {name: /^Architect/})).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(mode).toBeFocused();
	await expectValue(mode, 'normal');
});

test('CHAT-04: thread details rows and fields do not drag the native window', async () => {
	const trigger = page.getByRole('button', {name: 'Thread details'});
	await trigger.click();
	const dialog = page.getByRole('dialog', {name: 'Thread details'});
	const notes = dialog.getByText('Project notes');
	await notes.click();
	const editor = dialog.getByRole('textbox', {name: 'Project notes'});
	await expect(editor).toBeVisible();
	for (const element of [notes, editor]) {
		await expect(element).toHaveCSS('app-region', 'no-drag');
	}
	await page.keyboard.press('Escape');
	await expect(trigger).toBeFocused();
});

test('model controls use the confirmed provider response without applying it to a new draft-only thread (CHAT-10 ACP-14)', async () => {
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('fixture request');
	await input.press('Enter');
	const provider = page.getByRole('combobox', {
		name: /provider for this thread in project/,
	});
	const model = page.getByRole('combobox', {
		name: /model for this thread in project/,
	});
	await expect(provider).toBeEnabled();
	await choose(provider, 'b');
	await expectValue(provider, 'b');
	await expectValue(model, 'confirmed');
	await createDraftThread(
		page,
		page.getByRole('button', {name: 'new thread', exact: true}),
	);
	await expect(
		page.getByRole('button', {
			name: /model and provider for this thread in project/,
		}),
	).toBeEnabled();
	await expect(model).toHaveCount(0);
	const threads = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		if (!ui.ok || !ui.value.activeProjectId) throw new Error('fixture scope');
		return desktop.listThreads({
			projectId: ui.value.activeProjectId,
			archiveState: 'active',
		});
	});
	expect(
		threads.ok &&
			threads.value.filter(thread => thread.nanocoderSessionId !== null).length,
	).toBe(1);
	await input.fill('independent chat');
	await input.press('Enter');
	await expectValue(provider, 'a');
	await expectValue(model, 'old');
	await page
		.locator('.thread-row')
		.filter({hasText: 'fixture request'})
		.locator('.thread-open')
		.click();
	await expectValue(provider, 'b');
	await expectValue(model, 'confirmed');
});

test('native yolo cancellation is the default and accepted pending yolo is never restored on restart (DEC-31)', async () => {
	await app.evaluate(({dialog}) => {
		const state = globalThis as unknown as {
			acceptYolo: boolean;
			yoloCalls: Array<{defaultId?: number; cancelId?: number}>;
		};
		state.acceptYolo = false;
		state.yoloCalls = [];
		dialog.showMessageBox = (async (...args: unknown[]) => {
			state.yoloCalls.push(
				args.at(-1) as {defaultId?: number; cancelId?: number},
			);
			return {response: state.acceptYolo ? 1 : 0, checkboxChecked: false};
		}) as typeof dialog.showMessageBox;
	});
	const mode = page.getByRole('combobox', {
		name: 'mode for this thread',
		exact: true,
	});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('preserved fixture draft');
	await choose(mode, 'yolo');
	await expect(mode).toBeEnabled();
	await expectValue(mode, 'normal');
	await expect(input).toHaveValue('preserved fixture draft');
	await app.evaluate(() => {
		(globalThis as unknown as {acceptYolo: boolean}).acceptYolo = true;
	});
	await choose(mode, 'yolo');
	await expectValue(mode, 'yolo');
	await expect(
		page.getByText('yolo · pending first message.', {exact: false}),
	).toBeAttached();
	await page
		.getByRole('button', {
			name: 'mode and project default details',
			exact: true,
		})
		.click();
	await expect(
		page.getByRole('button', {
			name: "use as this project's default",
			exact: true,
		}),
	).toBeDisabled();
	await input.press('Enter');
	await expect(input).toHaveValue('');
	await expect(turnEnded(page)).toBeVisible();
	const restarted = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		if (!ui.ok || !ui.value.activeProjectId) throw new Error('fixture scope');
		return desktop.restartProject({projectId: ui.value.activeProjectId});
	});
	expect(
		restarted.ok && restarted.value.status,
		restarted.ok
			? undefined
			: `restartProject error code: ${restarted.error.code}`,
	).toBe('ready');
	await expectValue(mode, 'normal');
	const calls = await app.evaluate(
		() =>
			(
				globalThis as unknown as {
					yoloCalls: Array<{defaultId?: number; cancelId?: number}>;
				}
			).yoloCalls,
	);
	expect(calls).toHaveLength(2);
	for (const call of calls)
		expect([call.defaultId, call.cancelId]).toEqual([0, 0]);
});
