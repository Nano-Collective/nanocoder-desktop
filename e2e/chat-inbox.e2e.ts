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
		await capture.openProject(capture.project('Harbour', 'ask-user'));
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
		await expect(turnEnded(page)).toBeVisible();
		await page.getByRole('button', {name: 'Activity inbox'}).click();
		const history = page.getByRole('region', {name: 'Activity history'});
		await expect(history.getByRole('button')).toHaveCount(1);
		await expect(history).toContainText('Question answered · Resolved');
		await expect(history).toContainText('Finished');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-22 unread chats and pending decisions return to the exact thread', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	const inbox = page.getByRole('region', {name: 'Chat inbox'});
	const request = page.getByRole('region', {name: 'Permission request'});
	try {
		await capture.openProject(capture.project('Harbour', 'ok'));
		await expect(input).toBeEditable();
		await input.fill('Run echo hi as a test.');
		await input.press('Enter');
		await expect(request).toContainText('execute_bash: echo hi');
		await button('new thread').click();
		await expect(request).toHaveCount(0);
		await expect(button('Inbox')).toBeVisible();
		await button('Inbox').click();
		await inbox.getByRole('button', {name: 'Filter inbox'}).click();
		await button('Unread').click();
		const review = inbox.getByRole('button', {name: /^Run echo hi/});
		await expect(review).toContainText('Harbour');
		await review.click();
		await expect(request).toContainText('execute_bash: echo hi');
		await expect(review).toBeVisible();
		await request.getByRole('radio', {name: 'Deny'}).check();
		await expect(review).toBeVisible();
		await request.getByRole('button', {name: 'Confirm'}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(inbox.getByText('Needs you')).toHaveCount(0);
		await button('New thread').click();
		await inbox.getByRole('button', {name: 'Activity history'}).click();
		const history = page.getByRole('region', {name: 'Activity history'});
		await expect(history).toContainText('Finished');
		await history.getByRole('button', {name: /Tool denied · Resolved/}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(request).toHaveCount(0);
		await button('Close inbox').click();
		await button('thread actions').click();
		await button('Mark unread').click();
		await button('new thread').click();
		await button('Inbox').click();
		await button('Filter inbox').click();
		await button('Unread').click();
		await expect(review).toContainText('Harbour');
		await review.click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(review).toHaveCount(0);
		await expect(inbox).toContainText('No unread chats');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('the narrow inbox opens a waiting chat in another project without answering it', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	const request = page.getByRole('region', {name: 'Permission request'});
	const inbox = page.getByRole('region', {name: 'Chat inbox'});
	try {
		await capture.openProject(capture.project('Harbour', 'ok'));
		await input.fill('Check the north pier.');
		await input.press('Enter');
		await expect(request).toContainText('execute_bash: echo hi');
		await capture.openProject(capture.project('Ledger', 'ok'));
		await expect(request).toHaveCount(0);
		await input.fill('Leave this draft alone');
		await setWidth(page, 840);
		await button('Inbox').click();
		await inbox.getByRole('searchbox').fill('no such thread');
		await expect(inbox).toContainText('No matching chats');
		await page.keyboard.press('Escape');
		await button('Close inbox').click();
		await expect(input).toHaveValue('Leave this draft alone');
		await button('Inbox').click();
		await button('Filter inbox').click();
		await button('By project').click();
		await expect(inbox).toContainText('Ledger');
		await inbox.getByRole('button', {name: /north pier.*Harbour/}).click();
		await expect(inbox).toHaveCount(0);
		await expect(request).toContainText('execute_bash: echo hi');
		await expect(request.getByRole('button', {name: 'Confirm'})).toBeDisabled();
		await request.getByRole('radio', {name: 'Deny'}).check();
		await request.getByRole('button', {name: 'Confirm'}).click();
		await expect(turnEnded(page)).toBeVisible();
		await button('Inbox').click();
		await button('Activity history').click();
		await expect(
			page.getByRole('region', {name: 'Activity history'}),
		).toContainText('Tool denied');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
