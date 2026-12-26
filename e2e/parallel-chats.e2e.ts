import {rmSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {turnCancelled, turnEnded} from './qa/turn-state';
import {launchCapture} from './qa/ui-capture/harness';
import {workbenchToggle} from './qa/workbench';

test('CHAT-17 a second thread and a side chat finish before the first thread is cancelled', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	const running = page.getByRole('button', {name: /^List arrivals .*running$/});
	try {
		await capture.openProject(capture.project('Harbour', 'wait-for-cancel'));
		await message.fill('List arrivals');
		await message.press('Enter');
		await expect(page.getByText('Working on it.', {exact: true})).toBeVisible();
		await expect(running).toBeVisible();
		capture.project('Harbour', 'reported-usage');
		await page.getByRole('button', {name: 'new thread', exact: true}).click();
		await message.fill('Compare the piers');
		await message.press('Enter');
		await expect(turnEnded(page)).toBeVisible();
		await expect(running).toBeVisible();
		await running.click();
		await expect(page.getByRole('button', {name: 'keep reading'})).toHaveCount(
			0,
		);
		await workbenchToggle(page).click();
		await page.locator('.launch-actions').getByText('Side chat').click();
		const side = page.locator('.side-chat');
		const input = side.getByRole('textbox', {name: 'Side chat message'});
		await input.fill('Count visits');
		await input.press('Enter');
		await expect(
			side.getByText('Reported usage fixture.', {exact: true}),
		).toBeVisible();
		await expect(side.locator('[data-stop-reason=end_turn]')).toBeVisible();
		await expect(running).toBeVisible();
		await page.getByRole('button', {name: 'cancel turn', exact: true}).click();
		await expect(turnCancelled(page)).toBeVisible();
		await expect(side.locator('[data-stop-reason=end_turn]')).toBeVisible();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-21 cancelling a second question does not clear or submit another thread’s draft', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	const panel = page.getByRole('alertdialog', {name: 'Nanocoder questions'});
	const answer = panel.getByRole('textbox');
	try {
		await capture.openProject(capture.project('Harbour', 'questions'));
		await message.fill('North pier export');
		await message.press('Enter');
		await answer.fill('Only last Friday.');
		await page.getByRole('button', {name: 'new thread', exact: true}).click();
		await message.fill('South pier export');
		await message.press('Enter');
		await expect(answer).toHaveValue('');
		await answer.fill('All of last month.');
		await panel.getByRole('button', {name: 'cancel turn'}).click();
		await expect(panel).toHaveCount(0);
		await page
			.getByRole('button', {name: /^North pier export .*approval required$/})
			.click();
		await expect(answer).toHaveValue('Only last Friday.');
		await workbenchToggle(page).click();
		await page.locator('.launch-actions').getByText('Side chat').click();
		const side = page.locator('.side-chat');
		const input = side.getByRole('textbox', {name: 'Side chat message'});
		await input.fill('Pier by pier');
		await input.press('Enter');
		const sidePanel = side.getByRole('alertdialog', {
			name: 'Nanocoder questions',
		});
		await expect(sidePanel).toBeVisible();
		await expect(input).toHaveCount(0);
		await sidePanel.getByRole('textbox').fill('Separate the piers.');
		await sidePanel.getByRole('button', {name: 'cancel turn'}).click();
		await expect(sidePanel).toHaveCount(0);
		await expect(input).toBeEditable();
		await expect(answer).toHaveValue('Only last Friday.');
		await answer.press('Enter');
		await panel.getByRole('button', {name: 'CSV'}).click();
		await panel.getByRole('button', {name: 'Newest first'}).click();
		await expect(panel).toContainText('Nothing sent yet.');
		await panel.getByRole('button', {name: 'Submit answers'}).click();
		await expect(
			page.getByText('Received all three answers.', {exact: true}),
		).toBeVisible();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
