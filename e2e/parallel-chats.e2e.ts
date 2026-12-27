import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {expect, test} from '@playwright/test';
import {turnCancelled, turnEnded} from './qa/turn-state';
import {launchCapture} from './qa/ui-capture/harness';
import {workbenchToggle} from './qa/workbench';

for (const side of [false, true]) {
	test(`CHAT-17 Stop during preparation keeps the ${side ? 'side' : 'main'} draft and attachment for a single retry`, async () => {
		const capture = await launchCapture();
		const {page} = capture;
		try {
			const project = capture.project('Harbour', 'held-new');
			writeFileSync(path.join(project, 'traffic.csv'), 'pier,visits');
			await capture.openChatProject(project);
			if (side) {
				await workbenchToggle(page).click();
				await page.locator('.launch-actions').getByText('Side chat').click();
			}
			const input = page.getByRole('textbox', {
				name: side ? 'Side chat message' : 'message',
				exact: true,
			});
			await input.pressSequentially('Inspect @traf');
			await page.getByRole('option', {name: /traffic.csv/}).click();
			await input.press('Enter');
			await expect
				.poll(() => existsSync(path.join(project, '.fake-preparing')))
				.toBe(true);
			await page
				.getByRole('button', {
					name: side ? 'Stop side chat' : 'cancel turn',
					exact: true,
				})
				.click();
			await expect(
				page.getByRole('button', {name: 'cancelling turn'}),
			).toBeVisible();
			writeFileSync(path.join(project, '.fake-release'), '');
			await expect(input).toHaveValue('Inspect ');
			const chip = page.getByRole('button', {name: 'remove traffic.csv'});
			await expect(chip).toBeVisible();
			const prompts = path.join(project, '.fake-prompts');
			expect(existsSync(prompts)).toBe(false);
			await input.press('Enter');
			await expect(
				page.getByText('Received the message.', {exact: true}),
			).toBeVisible();
			await expect(chip).toHaveCount(0);
			expect(readFileSync(prompts, 'utf8')).toBe('file\n');
		} finally {
			await capture.app.close();
			rmSync(capture.work, {recursive: true, force: true});
		}
	});
}

test('CHAT-18 a side approval never intercepts a number typed in the main answer', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	const answer = page.getByRole('textbox', {name: 'Your answer for Arrivals'});
	try {
		await capture.openChatProject(capture.project('Harbour', 'questions'));
		await message.fill('Export arrivals');
		await message.press('Enter');
		await answer.fill('Pier ');
		capture.project('Harbour', 'ok');
		await workbenchToggle(page).click();
		await page.locator('.launch-actions').getByText('Side chat').click();
		const side = page.locator('.side-chat');
		const input = side.getByRole('textbox', {name: 'Side chat message'});
		await input.fill('Check the export');
		await input.press('Enter');
		await answer.focus();
		const approval = side.getByRole('alertdialog', {name: 'approval required'});
		await expect(approval).toBeVisible();
		await page.keyboard.press('1');
		await expect(answer).toHaveValue('Pier 1');
		await expect(approval).toBeVisible();
		await approval.focus();
		await page.keyboard.press('2');
		await expect(approval).toHaveCount(0);
		await expect(answer).toHaveValue('Pier 1');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-21 both views of one pending question share edits and review', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	try {
		await capture.openChatProject(capture.project('Harbour', 'questions'));
		await message.fill('Main draft');
		await workbenchToggle(page).click();
		await page.locator('.launch-actions').getByText('Side chat').click();
		const side = page.locator('.side-chat');
		const input = side.getByRole('textbox', {name: 'Side chat message'});
		await input.fill('Second export');
		await input.press('Enter');
		const field = side.getByRole('textbox', {name: 'Your answer for Arrivals'});
		await field.fill('Monday');
		await page
			.getByRole('button', {name: /^Second export .*approval required$/})
			.click();
		const main = page.locator('.shell-conversation-footer');
		const answer = main.getByRole('textbox', {
			name: 'Your answer for Arrivals',
		});
		await expect(answer).toHaveValue('Monday');
		await answer.fill('Only last Friday.');
		await expect(field).toHaveValue('Only last Friday.');
		await answer.press('Enter');
		await main.getByRole('button', {name: 'CSV'}).click();
		await side.getByRole('button', {name: 'Newest first'}).click();
		await expect(main.locator('.question-answers li p')).toHaveText([
			'Only last Friday.',
			'CSV',
			'Newest first',
		]);
		await side.getByRole('button', {name: 'Submit answers'}).click();
		await expect(main.locator('.question-banner')).toHaveCount(0);
		await expect(side.getByText('Received all three answers.')).toBeVisible();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-21 a folded question leaves conversation Find available', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	try {
		await capture.openChatProject(capture.project('Harbour', 'questions'));
		const message = page.getByRole('textbox', {name: 'message', exact: true});
		await message.fill('Find this export');
		await message.press('Enter');
		await page.getByRole('button', {name: 'Collapse question'}).click();
		await page.keyboard.press(
			process.platform === 'darwin' ? 'Meta+f' : 'Control+f',
		);
		await expect(
			page.getByRole('searchbox', {name: 'find in conversation'}),
		).toBeFocused();
		await expect(
			page.getByRole('button', {name: 'Show question'}),
		).toBeVisible();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-17 a second thread and a side chat finish before the first thread is cancelled', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	const running = page.getByRole('button', {name: /^List arrivals .*running$/});
	try {
		await capture.openChatProject(
			capture.project('Harbour', 'wait-for-cancel'),
		);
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
		await capture.openChatProject(capture.project('Harbour', 'questions'));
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
		await expect(turnCancelled(page)).toBeVisible();
		await expect(page.locator('.question-receipt')).toHaveCount(0);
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
		await expect(side.locator('[data-stop-reason=cancelled]')).toBeVisible();
		await expect(side.locator('.question-receipt')).toHaveCount(0);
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
