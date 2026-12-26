import {rmSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {choose} from './qa/dropdown';
import {launchCapture} from './qa/ui-capture/harness';

test('CHAT-06: approving a scheduled plan never answers its tool request', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	try {
		await capture.openProject(capture.project('review', 'ok'));
		await expect(
			page.getByRole('textbox', {name: 'message', exact: true}),
		).toBeEnabled();
		await button('settings').click();
		await page.getByRole('tab', {name: 'scheduled tasks'}).click();
		await page.getByLabel('Task plan').fill('Review recent changes.');
		await choose(page.getByRole('combobox', {name: 'Start plan'}), 'scheduled');
		await expect(button('Review plan')).toBeDisabled();
		await page.getByLabel('Start time').fill('2099-01-01T10:00');
		await button('Review plan').click();
		await button('Approve and schedule').click();
		await expect(button('View chat')).toHaveCount(0);
		await button('Run now').click();
		await button('Cancel').click();
		await expect(button('View chat')).toHaveCount(0);
		await button('Run now').click();
		await button('Approve and run').click();
		await expect(button('Stop run')).toBeVisible();
		await button('View chat').click();
		const card = page.getByRole('region', {name: 'permission request'});
		await expect(card.getByRole('radio', {name: 'Deny'})).toBeVisible();
		await button('cancel turn').click();
		await expect(card).toHaveCount(0);
		await button('settings').click();
		await page.getByRole('tab', {name: 'scheduled tasks'}).click();
		await expect(page.getByRole('tabpanel')).toContainText('Failed');
		await expect(button('Run now')).toHaveCount(0);
		await button('Remove plan').click();
		await expect(page.getByLabel('Task plan')).toHaveValue('');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('DEC-58: Settings approves plans and only the latest run has thread controls', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const tab = page.getByRole('tab', {name: 'scheduled tasks'});
	const settings = page.getByRole('tabpanel', {name: 'scheduled tasks'});
	const automations = page.getByRole('region', {name: 'Automations'});
	const sessions = () =>
		page.evaluate(async () => {
			const api = (window as unknown as {desktop: DesktopApi}).desktop;
			const ui = await api.getUiState({});
			if (!ui.ok || !ui.value.activeProjectId)
				throw new Error('Missing project');
			const threads = await api.listThreads({
				projectId: ui.value.activeProjectId,
				archiveState: 'active',
			});
			if (!threads.ok) throw new Error(threads.error.message);
			return threads.value.filter(row => row.nanocoderSessionId);
		});
	try {
		const project = capture.project('harbour', 'echo-text');
		await capture.openProject(project);
		await expect(
			page.getByRole('textbox', {name: 'message', exact: true}),
		).toBeEnabled();
		await expect(button('Tasks and activity')).toHaveCount(0);
		await button('Activity inbox').click();
		await page.getByText('Chat context and tools').click();
		await expect(page.getByText('No draft attachments.')).toBeVisible();
		await page.getByText('Project notes').click();
		await page.getByLabel('Project notes').fill('Do not modify files.');
		await button('Close activity').click();
		await button('settings').click();
		await tab.click();
		await expect(settings).toContainText('Reloading or quitting');
		await page.getByLabel('Task plan').fill('Review recent changes.');
		await button('Add notes to plan').click();
		await choose(page.getByRole('combobox', {name: 'Repeat task'}), '3600000');
		await button('Review plan').click();
		await expect(settings).toContainText(project);
		await expect(settings).toContainText('Do not modify files.');
		await expect(settings).toContainText('Existing tool permissions apply.');
		expect(await sessions()).toHaveLength(0);
		await button('Approve and run').click();
		await expect(settings).toContainText('Last run finished.');
		const [first] = await sessions();
		expect(first.mode).toBe('normal');
		await button('View chat').click();
		await button('Thread details').click();
		await expect(automations).toContainText('Hourly');
		await button('Pause').click();
		await expect(automations).toContainText('Paused');
		await button('Resume').click();
		await button('Approve and schedule').click();
		await button('Manage').click();
		await expect(tab).toHaveAttribute('aria-selected', 'true');
		await expect(settings).toContainText('Next run');
		await page.keyboard.press('Escape');
		await expect(button('Thread details')).toBeFocused();
		await button('Thread details').click();
		await button('Run now').click();
		await expect(automations).toContainText('new chat in normal mode');
		expect(await sessions()).toHaveLength(1);
		await button('Approve and run').click();
		await expect(automations).toHaveCount(0);
		await expect.poll(sessions).toHaveLength(2);
		const runs = await sessions();
		expect(new Set(runs.map(row => row.nanocoderSessionId)).size).toBe(2);
		await page.keyboard.press('Escape');
		await button('settings').click();
		await tab.click();
		await expect(settings).toContainText('Last run finished.');
		await button('Pause and edit').click();
		await button('Cancel edit').click();
		await expect(settings).toContainText('Paused');
		await page.reload();
		await button('settings').click();
		await tab.click();
		await expect(settings).toContainText('New plan');
		await expect(settings).not.toContainText('Review recent changes.');
		await expect(button('Add notes to plan')).toHaveCount(0);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
