import {rmSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {turnEnded} from './qa/turn-state';
import {launchCapture, setWidth} from './qa/ui-capture/harness';

test('CHAT-06 moving through a question and reopening it does not answer', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const question = page.getByRole('alertdialog', {
		name: 'Nanocoder needs a choice',
	});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	try {
		await capture.openChatProject(capture.project('Harbour', 'ask-user'));
		await input.fill('Which arrivals should I export?');
		await input.press('Enter');
		await expect(question).toBeVisible();
		await page.keyboard.press('ArrowUp');
		await expect(
			question.getByRole('button', {name: 'Second choice'}),
		).toBeFocused();
		await page.keyboard.press('Escape');
		await page.getByRole('button', {name: 'Show question'}).click();
		await expect(question).toBeVisible();
		await page.keyboard.press('ArrowDown');
		await expect(
			question.getByRole('button', {name: 'First choice'}),
		).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(question).toContainText('Nothing sent yet.');
		await expect(turnEnded(page)).toHaveCount(0);
		await question.getByRole('button', {name: 'Submit answer'}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(page.locator('.gate-message-tool code')).toHaveText(
			'selected answer-0',
		);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-22 Threads keeps pending approvals reachable without Inbox or Activity', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	const request = page.getByRole('region', {name: 'Permission request'});
	try {
		await capture.openChatProject(capture.project('Harbour', 'ok'));
		await expect(input).toBeEditable();
		await input.fill('Run echo hi as a test.');
		await input.press('Enter');
		await expect(request).toContainText('execute_bash: echo hi');
		await button('new thread').click();
		await expect(request).toHaveCount(0);
		await expect(button('Inbox')).toHaveCount(0);
		await expect(button('Activity inbox')).toHaveCount(0);
		await expect(button('Activity history')).toHaveCount(0);
		await expect(button('Thread details')).toBeVisible();
		await expect(button('Toggle workbench')).toBeVisible();
		await button('Sidebar view: Projects').click();
		await button('Threads').click();
		await button('Filter by project or status').click();
		await button('Completed').click();
		await button('Done').click();
		await button('Approval outside filter · 1').click();
		const review = page.getByRole('button', {
			name: /^Run echo hi.*approval required$/,
		});
		await expect(review).toContainText('Harbour');
		await expect(review.locator('.thread-indicator')).toHaveAttribute(
			'data-indicator',
			'waiting-approval',
		);
		await review.click();
		await expect(request).toContainText('execute_bash: echo hi');
		await expect(review).toBeVisible();
		await request.getByRole('radio', {name: 'Deny'}).check();
		await expect(review).toBeVisible();
		await request.getByRole('button', {name: 'Confirm'}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(review).toHaveCount(0);
		await button('Clear filters').click();
		await button('new thread').click();
		const finished = page.getByRole('button', {name: /^Run echo hi.*ready$/});
		await expect(finished.locator('.thread-indicator')).toHaveAttribute(
			'data-indicator',
			'completed',
		);
		await finished.click();
		await expect(turnEnded(page)).toContainText('Tool denied.');
		await expect(request).toHaveCount(0);
		await button('thread actions').click();
		await expect(button('archive thread…')).toBeVisible();
		await expect(button('Mark unread')).toHaveCount(0);
		await expect(button('Mark read')).toHaveCount(0);
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('the compact sidebar opens a waiting chat in another project without answering it', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	const request = page.getByRole('region', {name: 'Permission request'});
	try {
		await capture.openChatProject(capture.project('Harbour', 'ok'));
		await input.fill('Check the north pier.');
		await input.press('Enter');
		await expect(request).toContainText('execute_bash: echo hi');
		await capture.openChatProject(capture.project('Ledger', 'ok'));
		await expect(request).toHaveCount(0);
		await input.fill('Leave this draft alone');
		await setWidth(page, 840);
		await expect(button('Inbox')).toHaveCount(0);
		await expect(button('Activity inbox')).toHaveCount(0);
		await button('Ledger threads').click();
		await expect(button('New thread in Ledger')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(input).toHaveValue('Leave this draft alone');
		await button('Harbour threads').click();
		const harbour = page.getByRole('dialog', {name: 'Harbour threads'});
		const review = harbour.getByRole('button', {name: /north pier/});
		await expect(review).toHaveAccessibleDescription('approval required');
		await review.click();
		await expect(harbour).toHaveCount(0);
		await expect(request).toContainText('execute_bash: echo hi');
		await expect(request.getByRole('button', {name: 'Confirm'})).toBeDisabled();
		await request.getByRole('radio', {name: 'Deny'}).check();
		await request.getByRole('button', {name: 'Confirm'}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(turnEnded(page)).toContainText('Tool denied.');
		await button('Harbour threads').click();
		await expect(review).toHaveAccessibleDescription('completed');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
