import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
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
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openFolderFromPalette} from './qa/open-folder';
import {openRuntimeSettings} from './qa/runtime-settings';
import {turnCancelled, turnEnded} from './qa/turn-state';

const queueKeys =
	process.platform === 'darwin'
		? '↵ queue · ⇧↵ newline'
		: 'Enter queue · Shift+Enter newline';

const work = realpathSync.native(
	mkdtempSync(path.join(tmpdir(), 'nd-approvals-')),
);
const cli = path.join(work, 'nanocoder/dist/cli.js');
let app: ElectronApplication;
let page: Page;
let projectCount = 0;
const cards = () => page.getByRole('region', {name: 'permission request'});
const dialogs = () => page.getByRole('alertdialog');
const input = () => page.getByRole('textbox', {name: 'message'});
const paletteKey = process.platform === 'darwin' ? 'Meta+k' : 'Control+k';

test.beforeAll(async () => {
	mkdirSync(path.dirname(cli), {recursive: true});
	copyFileSync('source/main/nanocoder/fixtures/fake-nanocoder.mjs', cli);
	writeFileSync(
		path.join(work, 'nanocoder/package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
});

test.afterAll(async () => {
	await app?.close();
	rmSync(work, {recursive: true, force: true});
});

async function open(mode = 'ok') {
	const folder = path.join(work, `project-${++projectCount}`);
	mkdirSync(folder);
	writeFileSync(path.join(folder, '.fake-nanocoder'), mode);
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
	}, folder);
	await openFolderFromPalette(page, folder);
	const setup = await openRuntimeSettings(page);
	await expect(setup.locator('.runtime-rows')).toContainText(folder);
	await page.keyboard.press('Escape');
	await expect(setup).toBeHidden();
	await expect(input()).toBeEnabled();
}

async function prompt() {
	await input().fill('fixture approval request');
	await input().focus();
	await page.keyboard.press('Enter');
}

const cancel = () =>
	page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		return desktop.cancelThread({
			projectId:
				(ui.ok && ui.value.activeProjectId) ||
				'11111111-1111-4111-8111-111111111111',
			threadId:
				(ui.ok && ui.value.activeThreadId) ||
				'22222222-2222-4222-8222-222222222222',
		});
	});

test('cancel closes every pending permission as Interrupted, never allowed, and permits the next turn', async () => {
	await open('two-tools');
	await prompt();
	await expect(page.getByText('1 more request', {exact: true})).toBeVisible();
	await expect(
		page.getByRole('button', {name: 'cancel turn', exact: true}),
	).toBeVisible();
	await page.getByRole('button', {name: 'cancel turn', exact: true}).click();
	await expect(cards()).toHaveCount(0);
	await expect(page.getByText('turn interrupted')).toBeVisible();
	await expect(turnCancelled(page)).toHaveCount(1);
	await expect(page.locator('.ui-badge--interrupted')).toBeVisible();
	await expect(input()).toBeEnabled();
	await expect(input()).toBeFocused();
	const tools = page.locator('.gate-message-tool');
	await expect(tools.locator('.stream-tool-name')).toHaveText([
		'execute_bash: echo call_1',
		'execute_bash: echo call_2',
	]);
	await expect(tools.locator('.stream-tool-state')).toHaveText([
		'failed',
		'failed',
	]);
	await prompt();
	await expect(page.getByText('1 more request', {exact: true})).toBeVisible();
	await page.getByRole('button', {name: 'cancel turn', exact: true}).click();
	await expect(page.getByText('turn interrupted')).toBeVisible();
	await expect(turnCancelled(page)).toHaveCount(1);
});

test('permission takes focus, supports only its offered numbered choices and restores the composer', async () => {
	await open();
	await prompt();
	await expect(dialogs()).toBeFocused();
	await expect(dialogs()).toHaveAccessibleName('approval required');
	await expect(dialogs()).toHaveAccessibleDescription(
		/^Nanocoder · execute_bash · normal mode .+ Approval lets Nanocoder try this action. It may still fail\.$/,
	);
	await expect(cards().getByRole('radio').nth(0)).toHaveAccessibleName('Allow');
	await expect(cards().getByRole('radio').nth(1)).toHaveAccessibleName('Deny');
	await expect(cards().locator('.approval-option > span')).toHaveText([
		'1',
		'2',
	]);
	await page.keyboard.press('9');
	await expect(cards()).toBeVisible();
	await dialogs().dispatchEvent('keydown', {key: '1', repeat: true});
	await expect(cards()).toBeVisible();
	await page
		.getByRole('button', {name: 'command palette', exact: true})
		.focus();
	await page.keyboard.press('1');
	await expect(cards()).toBeVisible();
	await dialogs().focus();
	await page.keyboard.press('2');
	await expect(cards()).toHaveCount(0);
	await expect(turnEnded(page)).toBeVisible();
	await expect(input()).toBeFocused();
});

test('empty or modified key events never select a permission option', async () => {
	await open();
	await prompt();
	await expect(dialogs()).toBeFocused();
	for (const event of [
		{key: ''},
		{key: '12'},
		{key: '1', shiftKey: true},
		{key: '1', altKey: true},
		{key: '1', ctrlKey: true},
		{key: '1', metaKey: true},
		{key: '1', repeat: true},
	]) {
		await dialogs().dispatchEvent('keydown', event);
		await expect(cards()).toBeVisible();
	}
	await dialogs().press('2');
	await expect(cards()).toHaveCount(0);
});

test('ask_user presents only Nanocoder question options and sends the selected answer', async () => {
	await open('ask-user');
	await prompt();
	const question = page.locator('dialog.question-dialog');
	await expect(question).toBeVisible();
	await expect(question).toHaveJSProperty('open', true);
	await expect(question).toHaveAttribute('role', 'alertdialog');
	await expect(question).toHaveAccessibleName('Nanocoder needs a choice');
	await expect(
		question.getByRole('button', {name: 'close choice', exact: true}),
	).toBeFocused();
	await expect(question).toContainText('Which fixture option?');
	await expect(question).toContainText('Choose an option or press its number.');
	await expect(question.getByRole('textbox')).toHaveCount(0);
	await expect(question.locator('.question-choice > span')).toHaveText([
		'1',
		'2',
	]);
	await expect(
		question.locator('.question-choice').nth(0),
	).toHaveAccessibleName('First choice');
	await expect(
		question.locator('.question-choice').nth(1),
	).toHaveAccessibleName('Second choice');
	await expect(cards()).toHaveCount(0);
	await page.keyboard.press('9');
	await expect(question).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(question).toHaveAttribute('data-expanded', 'false');
	await expect(cards()).toHaveCount(0);
	const expand = question.getByRole('button', {name: 'Show question'});
	await expect(expand).toBeFocused();
	await expect(page.getByText('turn ended: end_turn')).toHaveCount(0);
	await expect(page.getByText('selected answer-')).toHaveCount(0);
	await expect(question).toContainText('Which fixture option?');
	await expect(question.getByRole('textbox')).toHaveCount(0);
	await expand.click();
	await expect(
		question.locator('.question-choice').nth(0),
	).toHaveAccessibleName('First choice');
	await expect(
		question.locator('.question-choice').nth(1),
	).toHaveAccessibleName('Second choice');
	await page.keyboard.press('2');
	await expect(question.locator('.question-answers')).toContainText(
		'Second choice',
	);
	await expect(page.getByText('selected answer-1')).toHaveCount(0);
	await question.getByRole('button', {name: 'Submit answer'}).click();
	await expect(question).toHaveCount(0);
	await expect(cards()).toHaveCount(0);
	await expect(turnEnded(page)).toBeVisible();
	await expect(page.locator('.gate-message-tool code')).toHaveText(
		'selected answer-1',
	);
	await expect(input()).toBeFocused();
});

test('CHAT-21 a form keeps custom answers through collapse, navigation and review until explicit submission', async () => {
	await open('questions');
	await prompt();
	const panel = page.getByRole('alertdialog', {name: 'Nanocoder questions'});
	const text = panel.getByRole('textbox');
	const button = (name: string) =>
		panel.getByRole('button', {name, exact: true});
	await expect(text).toHaveCount(1);
	await expect(input()).toHaveCount(0);
	await button('Next').click();
	await expect(text).toHaveAttribute('aria-invalid', 'true');
	await text.fill('Last Friday');
	await text.press('Escape');
	await expect(text).toHaveValue('Last Friday');
	await expect(panel.locator('.question-choice')).toHaveCount(0);
	await expect(cards()).toHaveCount(0);
	await button('Show question').click();
	await text.press('Enter');
	await button('CSV').click();
	await button('Back').click();
	await expect(button('CSV')).toHaveAttribute('aria-pressed', 'true');
	await button('Back').click();
	await expect(text).toHaveValue('Last Friday');
	await button('Next').click();
	await button('Next').click();
	await button('Newest first').click();
	const rows = panel.locator('.question-answers li p');
	await expect(rows).toHaveText(['Last Friday', 'CSV', 'Newest first']);
	await button('Edit File format').click();
	await button('JSON').click();
	await button('Cancel').click();
	await expect(rows).toHaveText(['Last Friday', 'CSV', 'Newest first']);
	await button('Edit Arrivals').click();
	await text.fill('A'.repeat(2000));
	await button('Save answer').click();
	await expect(button('Submit answers')).toBeInViewport();
	await expect(rows.first()).toHaveText('A'.repeat(2000));
	await button('Edit Arrivals').click();
	await text.fill('Only last Friday.');
	await button('Save answer').click();
	await expect(rows).toHaveText(['Only last Friday.', 'CSV', 'Newest first']);
	const receipt = page.locator('.question-receipt');
	await expect(receipt).toHaveCount(0);
	await expect(turnEnded(page)).toHaveCount(0);
	await button('Submit answers').click();
	await expect(panel).toHaveCount(0);
	await expect(
		page.getByText('Received all three answers.', {exact: true}),
	).toBeVisible();
	await expect(turnEnded(page)).toBeVisible();
	await expect(receipt.locator('li p')).toHaveText([
		'Only last Friday.',
		'CSV',
		'Newest first',
	]);
	await receipt.getByText('3 answers submitted').click();
	await expect(receipt.locator('li').first()).not.toBeVisible();
});

test.describe('approval and overlay focus', () => {
	test.afterEach(async () => {
		if (await page.locator('dialog[open]').count())
			await page.keyboard.press('Escape');
		if (await page.locator('.approval-dialog').count()) await cancel();
	});

	test('explicit overlays return to the exact approval control and Escape never answers', async () => {
		await open('all-permissions');
		await prompt();
		await expect(dialogs()).toBeFocused();
		const origin = cards().getByRole('radio', {name: 'Allow always'});
		await origin.focus();
		for (const key of [paletteKey, '?']) {
			await page.keyboard.press(key);
			const overlay = page.locator('dialog[open]');
			await expect(overlay).toBeVisible();
			await expect
				.poll(() =>
					overlay.evaluate(dialog => dialog.contains(document.activeElement)),
				)
				.toBe(true);
			if (key === paletteKey) {
				await overlay.getByRole('combobox').fill('2');
				await expect(page.locator('.approval-dialog')).toHaveCount(1);
			}
			await page.keyboard.press('Escape');
			await expect(overlay).toHaveCount(0);
			await expect(origin).toBeFocused();
			await expect(cards()).toHaveCount(1);
		}
		await page.keyboard.press('Escape');
		await expect(origin).toBeFocused();
		await expect(cards()).toHaveCount(1);
		await page.getByRole('button', {name: 'Show saved draft'}).click();
		await expect(input()).toBeEnabled();
		await expect(
			page.getByRole('button', {name: 'queue follow-up', exact: true}),
		).toBeDisabled();
		await expect(input()).toHaveAccessibleDescription(
			'waiting for your decision · enter queues a follow-up for the next turn ' +
				queueKeys,
		);
		await origin.press('3');
		await expect(cards()).toHaveCount(0);
		await expect(input()).toBeFocused();
		await expect(input()).not.toHaveAccessibleDescription(
			'waiting for your decision · enter queues a follow-up for the next turn ' +
				queueKeys,
		);
	});

	for (const kind of ['palette', 'shortcuts'] as const) {
		const name = kind === 'palette' ? 'command palette' : 'keyboard shortcuts';
		const focusedControl = () =>
			kind === 'palette'
				? page.getByRole('combobox', {
						name: 'find a thread or action',
						exact: true,
					})
				: page.getByRole('button', {name: 'close keyboard shortcuts'});

		test(`an approval arriving during ${kind} is announced without stealing focus and takes focus after Escape`, async () => {
			await open();
			const persistent = page.locator('dialog [aria-label="notification"]');
			await expect(persistent).toHaveCount(1);
			await expect(persistent).toHaveText('');
			const previousRegion = await persistent.elementHandle();
			if (!previousRegion) throw new Error('Missing persistent modal region');
			await input().fill('fixture approval request');
			await input().focus();
			await page.evaluate(kind => {
				document
					.querySelector<HTMLFormElement>('.gate-composer')
					?.requestSubmit();
				const mac = navigator.platform.startsWith('Mac');
				document.dispatchEvent(
					new KeyboardEvent('keydown', {
						key: kind === 'palette' ? 'k' : '?',
						metaKey: kind === 'palette' && mac,
						ctrlKey: kind === 'palette' && !mac,
						bubbles: true,
					}),
				);
			}, kind);
			await expect(page.getByRole('dialog', {name, exact: true})).toBeVisible();
			await expect(page.locator('.approval-dialog')).toHaveCount(1);
			await expect(focusedControl()).toBeFocused();
			const notification = page.getByRole('status', {name: 'notification'});
			await expect(notification).toHaveAttribute('aria-live', 'polite');
			await expect(notification).toHaveText('approval required · 1 waiting');
			expect(
				await notification.evaluate(
					(region, previous) => region === previous,
					previousRegion,
				),
			).toBe(true);
			expect(
				await notification.evaluate(
					region =>
						region.closest('[inert], [aria-hidden="true"]') === null &&
						region.closest('dialog:modal')?.getAttribute('aria-label'),
				),
			).toBe(name);
			await expect(
				page.locator('[aria-label="notification"][aria-live="polite"]'),
			).toHaveCount(1);
			await previousRegion.dispose();
			await page.keyboard.press('Escape');
			await expect(page.locator('dialog[open]')).toHaveCount(0);
			await expect(dialogs()).toBeFocused();
			await expect(cards().getByRole('radio')).toHaveCount(2);
			await page.keyboard.press('2');
			await expect(cards()).toHaveCount(0);
			await expect(input()).toBeFocused();
		});

		test(`cancelling approval during ${kind} defers composer focus until Escape`, async () => {
			await open();
			await prompt();
			await expect(dialogs()).toBeFocused();
			await page.keyboard.press(kind === 'palette' ? paletteKey : '?');
			await expect(focusedControl()).toBeFocused();
			expect(await cancel()).toEqual({ok: true, value: null});
			await expect(page.locator('.approval-dialog')).toHaveCount(0);
			await expect(input()).toBeEnabled();
			await expect(focusedControl()).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(page.locator('dialog[open]')).toHaveCount(0);
			await expect(input()).toBeFocused();
			await expect(page.getByText('turn interrupted')).toBeVisible();
			await expect(turnCancelled(page)).toHaveCount(1);
		});
	}
});
