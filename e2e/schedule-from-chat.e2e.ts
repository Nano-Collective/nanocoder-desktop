import {rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {expect, type Page, test} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {choose, expectValue} from './qa/dropdown';
import {type Capture, launchCapture} from './qa/ui-capture/harness';
import {openWorkbenchTab} from './qa/workbench';

async function onlyPrompt(page: Page, text: string) {
	const prompts = page.locator('.gate-message-user');
	await expect(prompts).toHaveCount(1);
	await expect(prompts.getByText(text, {exact: true})).toBeVisible();
}

function chat(page: Page) {
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const sessions = () =>
		page.evaluate(async () => {
			const api = (window as unknown as {desktop: DesktopApi}).desktop;
			const ui = await api.getUiState({});
			if (!ui.ok || !ui.value.activeProjectId) throw new Error('No project');
			const result = await api.listThreads({
				projectId: ui.value.activeProjectId,
				archiveState: 'active',
			});
			if (!result.ok) throw new Error(result.error.message);
			return result.value.filter(row => row.nanocoderSessionId);
		});
	return {
		button,
		sessions,
		message: page.getByRole('textbox', {name: 'message', exact: true}),
		schedule: button('Schedule task'),
		plan: page.getByLabel('Task plan'),
		dialog: page.getByRole('alertdialog', {
			name: 'Schedule this task?',
			exact: true,
		}),
		permission: page.getByRole('alertdialog', {name: 'approval required'}),
		manage: async () => {
			await button('settings').click();
			await page.getByRole('tab', {name: 'scheduled tasks'}).click();
		},
	};
}

async function openProject(capture: Capture, folder: string) {
	writeFileSync(path.join(folder, '.fake-mcp-http'), '');
	await capture.openProject(folder);
	await expect(
		capture.page.locator('button.project-switch'),
	).toHaveAccessibleDescription(folder);
	await expect(chat(capture.page).message).toBeEnabled();
}

test('DEC-58: the tool opens an editable proposal, separate from unsent text, attachments and Settings drafts', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const {
		button,
		schedule,
		message,
		plan,
		dialog,
		sessions,
		permission,
		manage,
	} = chat(page);
	try {
		await expect(message).toBeEnabled();
		await expect(schedule).toHaveCount(0);
		const folder = capture.project('lighthouse', 'propose-schedule');
		writeFileSync(path.join(folder, 'notes.txt'), 'Attachment contents');
		await openProject(capture, folder);
		await expect(schedule).toHaveCount(0);
		await manage();
		await button('Release notes').click();
		await expect(plan).toHaveValue(/release notes/i);
		await plan.fill('A saved plan draft');
		await page.keyboard.press('Escape');
		await message.fill('Can you make that an automation?');
		await message.press('Enter');
		await expect(permission).toBeVisible();
		await expect(dialog).toHaveCount(0);
		await button('Show saved draft').click();
		await openWorkbenchTab(page, 'files');
		await page.getByRole('treeitem', {name: 'notes.txt'}).click();
		await button('attach to chat').click();
		await message.fill('a'.repeat(8001));
		await permission.press('1');
		await expect(dialog).toBeVisible();
		await expect(plan).toBeFocused();
		await expect(plan).toHaveValue('Summarise recent changes.');
		await expect(page.getByLabel('Plan name')).toHaveValue('Change summary');
		await expectValue(
			page.getByRole('combobox', {name: 'Repeat task'}),
			'86400000',
		);
		await expect(page.getByLabel('Start time')).toHaveValue('2099-01-01T08:00');
		await expect(dialog).not.toContainText('Attachment contents');
		await plan.press('1');
		await expect(plan).toHaveValue(/1/);
		await plan.fill('Report only test failures.');
		await button('Review plan').click();
		await expect(dialog).toContainText(folder);
		await expect(dialog).toContainText('Report only test failures.');
		await button('Back to editing').click();
		await expect(plan).toBeFocused();
		await button('Review plan').click();
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		await expect(message).toHaveValue('a'.repeat(8001));
		await expect(button('remove notes.txt')).toBeVisible();
		await manage();
		await expect(plan).toHaveValue('A saved plan draft');
		await button('Cancel').click();
		await expect(button('Remove plan')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await button('remove notes.txt').click();
		await message.fill('Try again.');
		await message.press('Enter');
		await permission.press('1');
		await expect(plan).toHaveValue('Summarise recent changes.');
		await page.getByLabel('Plan name').fill('Weekly update');
		await plan.fill('Summarise this week’s commits.');
		await page.getByLabel('Start time').fill('2099-01-01T09:30');
		const repeat = page.getByRole('combobox', {name: 'Repeat task'});
		await choose(repeat, '604800000');
		await button('Review plan').click();
		await expect(dialog).toContainText('Every 7 days');
		await expect(dialog).toContainText('Weekly update');
		await button('Approve and schedule').click();
		await expect(dialog).toHaveCount(0);
		await manage();
		await expect(page.getByText(/Next run/)).toBeVisible();
		await button('Pause and edit').click();
		await expect(page.getByLabel('Plan name')).toHaveValue('Weekly update');
		await expectValue(repeat, '604800000');
		await expect(plan).toHaveValue('Summarise this week’s commits.');
		await button('Cancel edit').click();
		expect(await sessions()).toHaveLength(1);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('DEC-58: an approved plan waits for the running chat without queuing its draft or taking focus', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const {button, message, plan, dialog, sessions, permission, manage} =
		chat(page);
	try {
		await openProject(capture, capture.project('harbour', 'propose-schedule'));
		await message.fill('Work on the current change.');
		await message.press('Enter');
		await button('Show saved draft').click();
		await message.fill('My next question');
		await permission.press('1');
		await expect(plan).toHaveValue('Summarise recent changes.');
		await plan.fill('Review the result.');
		await choose(page.getByRole('combobox', {name: 'Start plan'}), 'now');
		await choose(page.getByRole('combobox', {name: 'Repeat task'}), '0');
		await button('Review plan').click();
		await expect(dialog).toContainText('new chat in normal mode');
		await button('Approve and run').click();
		await expect(dialog).toHaveCount(0);
		await manage();
		await expect(page.getByText('Waiting for project')).toBeVisible();
		expect(await sessions()).toHaveLength(1);
		await page.keyboard.press('Escape');
		await expect(message).toHaveValue('My next question');
		await expect(
			page.getByRole('region', {name: 'queued follow-up'}),
		).toHaveCount(0);
		await button('cancel turn').click();
		await expect.poll(sessions, {timeout: 15000}).toHaveLength(2);
		const runs = await sessions();
		expect(new Set(runs.map(row => row.nanocoderSessionId)).size).toBe(2);
		expect(runs.every(row => row.mode === 'normal')).toBe(true);
		await expect(message).toHaveValue('My next question');
		await onlyPrompt(page, 'Work on the current change.');
		await button('settings').click();
		await page.getByRole('tab', {name: 'scheduled tasks'}).click();
		await button('View chat').click();
		await onlyPrompt(page, 'Review the result.');
		await expect(page.getByRole('list', {name: 'Attachments'})).toHaveCount(0);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('DEC-58: a conversational request, permission title or Thread details cannot authorise a schedule', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const {button, schedule, message, plan, dialog, sessions, manage} =
		chat(page);
	const card = page.getByRole('region', {name: 'permission request'});
	try {
		await openProject(capture, capture.project('port', 'propose-schedule'));
		await expect(schedule).toHaveCount(0);
		await message.fill('Can you schedule this?');
		await message.press('Enter');
		await expect(card).toBeVisible();
		await button('Thread details').click();
		await expect(
			page.getByRole('dialog', {name: 'Thread details'}),
		).toBeVisible();
		await expect(schedule).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(button('Thread details')).toBeFocused();
		await expect(card.getByRole('radio', {name: 'Deny'})).toBeVisible();
		await expect(dialog).toHaveCount(0);
		expect(await sessions()).toHaveLength(1);
		await card.getByRole('alertdialog').press('2');
		await expect(page.getByText(/Tool denied/)).toBeVisible();
		await expect(dialog).toHaveCount(0);
		await message.fill('Ask again.');
		await message.press('Enter');
		await card.getByRole('alertdialog').press('1');
		await expect(dialog).toBeVisible();
		await dialog.getByRole('button', {name: 'Cancel turn'}).click();
		await expect(dialog).toHaveCount(0);
		await manage();
		await expect(plan).toHaveValue('');
		await expect(button('Remove plan')).toHaveCount(0);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
