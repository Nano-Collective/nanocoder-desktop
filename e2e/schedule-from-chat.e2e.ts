import {rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {expect, type Page, test} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {choose, expectValue} from './qa/dropdown';
import {launchCapture} from './qa/ui-capture/harness';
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
		dialog: page.getByRole('dialog', {name: 'Schedule task', exact: true}),
	};
}

test('DEC-58: a new chat copies only text and restores an unfinished plan before importing another draft', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const {button, schedule, message, plan, dialog, sessions} = chat(page);
	try {
		await expect(message).toBeEnabled();
		await expect(schedule).toHaveCount(0);
		const folder = capture.project('lighthouse', 'echo-text');
		writeFileSync(path.join(folder, 'notes.txt'), 'Attachment contents');
		await capture.openProject(folder);
		await expect(schedule).toBeVisible();
		await openWorkbenchTab(page, 'files');
		await page.getByRole('treeitem', {name: 'notes.txt'}).click();
		await button('attach to chat').click();
		await message.fill('Review these changes.');
		await schedule.click();
		await expect(plan).toBeFocused();
		await expect(plan).toHaveValue('Review these changes.');
		await expect(dialog).toContainText('Attachments');
		await expect(dialog).not.toContainText('Attachment contents');
		await plan.fill('Report only test failures.');
		await button('Review plan').click();
		await expect(dialog).toContainText(folder);
		await expect(dialog).toContainText('Report only test failures.');
		await button('Back to editing').click();
		await expect(plan).toBeFocused();
		await button('Review plan').click();
		await page.keyboard.press('Escape');
		await expect(schedule).toBeFocused();
		await expect(message).toHaveValue('Review these changes.');
		await expect(button('remove notes.txt')).toBeVisible();
		await message.fill('Unrelated draft');
		await schedule.click();
		await expect(dialog).toContainText('Saved plan draft');
		await expect(plan).toHaveValue('Report only test failures.');
		await expect(button('Approve and run')).toHaveCount(0);
		await button('Review plan').click();
		expect(await sessions()).toHaveLength(0);
		await button('Approve and run').click();
		await expect(dialog).toContainText('Completed');
		await page.keyboard.press('Escape');
		await expect(message).toHaveValue('Unrelated draft');
		await expect(button('remove notes.txt')).toBeVisible();
		await message.fill('a'.repeat(8001));
		await schedule.click();
		await expect(dialog).toContainText('8,000');
		await expect(button('Review plan')).toBeDisabled();
		await button('Cancel').click();
		await expect(message).toHaveValue('a'.repeat(8001));
		await message.fill('');
		await schedule.click();
		await button('Release notes').click();
		await expect(plan).toHaveValue(/release notes/i);
		await expect(page.getByLabel('Plan name')).toHaveValue('Release notes');
		await page.getByLabel('Plan name').fill('Weekly update');
		await plan.fill('Summarise this week’s commits.');
		await choose(page.getByRole('combobox', {name: 'Start plan'}), 'scheduled');
		await page.getByLabel('Start time').fill('2099-01-01T09:30');
		const repeat = page.getByRole('combobox', {name: 'Repeat task'});
		await choose(repeat, '604800000');
		await button('Review plan').click();
		await expect(dialog).toContainText('Every 7 days');
		await expect(dialog).toContainText('Weekly update');
		await button('Approve and schedule').click();
		await expect(dialog).toContainText('Next run');
		await page.keyboard.press('Escape');
		await button('settings').click();
		await page.getByRole('tab', {name: 'scheduled tasks'}).click();
		await button('Pause and edit').click();
		await expect(page.getByLabel('Plan name')).toHaveValue('Weekly update');
		await expectValue(repeat, '604800000');
		await expect(plan).toHaveValue('Summarise this week’s commits.');
		await button('Cancel edit').click();
		expect(await sessions()).toHaveLength(1);
		await button('View chat').click();
		await onlyPrompt(page, 'Report only test failures.');
		await expect(page.getByRole('list', {name: 'Attachments'})).toHaveCount(0);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('DEC-58: an approved plan waits for the running chat without queuing its draft or taking focus', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const {button, schedule, message, plan, dialog, sessions} = chat(page);
	try {
		await capture.openProject(capture.project('harbour', 'wait-for-cancel'));
		await expect(schedule).toBeVisible();
		await message.fill('Work on the current change.');
		await message.press('Enter');
		await expect(page.getByText('Working on it.')).toBeVisible();
		await message.fill('My next question');
		await schedule.click();
		await expect(plan).toHaveValue('My next question');
		await plan.fill('Review the result.');
		await button('Review plan').click();
		await expect(dialog).toContainText('new chat in normal mode');
		await button('Approve and run').click();
		await expect(dialog).toContainText('Waiting for project');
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
		await button('cancel turn').click();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('DEC-58: Thread details can schedule while the composer is hidden without answering a tool request', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const {button, schedule, message, plan, dialog, sessions} = chat(page);
	const card = page.getByRole('region', {name: 'permission request'});
	try {
		await capture.openProject(capture.project('port', 'ok'));
		await expect(schedule).toBeVisible();
		await message.fill('Check the shell.');
		await message.press('Enter');
		await expect(card).toBeVisible();
		await button('Thread details').click();
		await page
			.getByRole('dialog', {name: 'Thread details'})
			.getByRole('button', {name: 'Schedule task'})
			.click();
		await expect(plan).toHaveValue('');
		await button('Risk review').click();
		await button('Review plan').click();
		await button('Approve and run').click();
		await expect(dialog).toContainText('Waiting for project');
		await button('Pause').click();
		await page.keyboard.press('Escape');
		await expect(button('Thread details')).toBeFocused();
		await expect(card.getByRole('radio', {name: 'Deny'})).toBeVisible();
		expect(await sessions()).toHaveLength(1);
		await button('cancel turn').click();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
