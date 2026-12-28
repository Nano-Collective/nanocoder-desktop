import {rmSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {launchCapture, setTheme, shot} from './qa/ui-capture/harness';
import {seedUsageDesign} from './qa/usage-history';

test('the profile shows opt-in activity and keeps day navigation inside the narrow drawer', async () => {
	const capture = await launchCapture();
	try {
		const {page} = capture;
		const button = (name: string) =>
			page.getByRole('button', {name, exact: true});
		const trigger = page.getByRole('button', {name: /, profile activity$/});
		const profile = page.getByRole('dialog', {name: 'Profile activity'});
		await page.setViewportSize({width: 1240, height: 790});
		await capture.openProject(capture.project('tide', 'reported-usage'));
		await trigger.click();
		await expect(profile).toContainText('Local activity is off');
		await page.keyboard.press('Escape');
		await expect(trigger).toBeFocused();
		await button('usage and stats').click();
		await button('Enable history').click();
		await expect(button('Pause history')).toBeVisible();
		await page.keyboard.press('Escape');
		const message = page.getByRole('textbox', {name: 'message', exact: true});
		await message.fill('Review the export');
		await message.press('Enter');
		await expect(
			page.getByText('Reported usage fixture.', {exact: true}),
		).toBeVisible();
		await expect(message).toBeEnabled();
		await trigger.click();
		await expect(profile).toContainText('1 turn in 1 chat');
		await expect(profile).toContainText('20 tokens');
		await expect(button('Next day')).toBeDisabled();
		const hours = profile.getByRole('group').getByRole('button');
		await expect(hours).toHaveCount(24);
		await page.keyboard.press('Tab');
		await page.keyboard.press('Home');
		await expect(hours.first()).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect(profile).toContainText('01:00');
		await page.keyboard.press('End');
		await expect(hours.last()).toBeFocused();
		await hours.last().click();
		await expect(hours.last()).toHaveAttribute('aria-pressed', 'true');
		await hours.last().click();
		await expect(profile).toContainText('Today');
		for (let i = 0; i < 6; i++) await button('Previous day').click();
		await expect(button('Previous day')).toBeDisabled();
		await expect(profile).toContainText('No activity on this day.');
		await page.keyboard.press(
			process.platform === 'darwin' ? 'Control+Meta+b' : 'Control+b',
		);
		await expect(button('hide sidebar')).toBeFocused();
		await expect(profile).toBeHidden();
		await page.setViewportSize({width: 640, height: 740});
		await button('show sidebar').click();
		await trigger.click();
		await expect(profile).toContainText('Today');
		await button('Previous day').click();
		await expect(profile).toContainText('Yesterday');
		await button('Next day').click();
		await expect(profile).toContainText('20 tokens');
		await button('Edit profile').click();
		await expect(page.locator('.profile-editor')).toBeVisible();
		await expect(
			page.getByRole('dialog', {name: 'Workspace sidebar'}),
		).toBeHidden();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-19 local activity keeps send-time selections separate from the loaded thread', async ({}, info) => {
	const recording = process.env.NANOCODER_USAGE_CAPTURE === '1';
	const size = {width: 1440, height: 1000};
	if (recording) test.setTimeout(90_000);
	const capture = await launchCapture({
		recordVideo: recording ? {dir: info.outputDir, size} : undefined,
	});
	try {
		const {page} = capture;
		const button = (name: string) =>
			page.getByRole('button', {name, exact: true});
		const project = capture.project('tide', 'usage-history');
		await capture.openProject(project);
		await expect(
			page.locator('button.project-switch'),
		).toHaveAccessibleDescription(project);
		const message = page.getByRole('textbox', {name: 'message', exact: true});
		await expect(message).toBeEnabled();
		await page.setViewportSize(size);
		await setTheme(page, 'dark');
		const snapshot = async (name: string) => {
			await shot(page, info.outputPath(`${name}.png`));
			if (recording)
				await page.waitForTimeout(
					name === 'activity' || name === 'thread' ? 3400 : 1800,
				);
		};
		await button('usage and stats').click();
		await expect(button('Enable history')).toBeVisible();
		await snapshot('consent');
		await button('Enable history').click();
		await expect(button('Pause history')).toBeVisible();
		await page.keyboard.press('Escape');
		for (const [index, text] of [
			'Export filtered rows as CSV',
			'Keep the current filters',
			'Check the column order',
			'Handle empty rows',
			'Test the keyboard shortcut',
			'Review the changes',
		].entries()) {
			await message.fill(text);
			await message.press('Enter');
			await expect(
				page.getByText(`Checked export step ${index + 1}.`, {exact: true}),
			).toBeVisible();
			await expect(message).toBeEnabled();
		}
		await button('usage and stats').click();
		const summary = page.locator('.usage-summary');
		await expect(summary).toContainText('5 of 6 turns reported');
		await expect(summary).toContainText('3 priced turns');
		await expect(page.locator('.usage-breakdown tbody tr')).toHaveCount(3);
		await button('Thread usage').click();
		await expect(page.getByText('Turn 5 of 6', {exact: true})).toBeVisible();
		await expect(page.locator('.usage-figure')).toContainText('10.8K tokens');
		await expect(page.locator('.usage-cards')).toContainText('9.42K / 1.38K');
		await expect(page.locator('.usage-turns tbody tr').first()).toContainText(
			'OpenRouter',
		);
		await expect(page.locator('.usage-turns tbody tr').first()).toContainText(
			'No report',
		);
		await expect(page.locator('.usage-turns tbody tr').nth(1)).toContainText(
			'Anthropic',
		);
		await expect(page.locator('.usage-cards meter')).toHaveCount(0);
		await expect(page.locator('.usage-title')).toContainText('11 tool calls');
		await snapshot('thread');
		await page.keyboard.press('Escape');
		seedUsageDesign(capture.work);
		await button('usage and stats').click();
		await expect(summary).toContainText('179 of 199 turns reported');
		await expect(summary).toContainText('116 priced turns');
		await expect(summary).toContainText('1.15M');
		await expect(summary.locator('data[value="1154355"]')).toHaveAttribute(
			'title',
			(1154355).toLocaleString(),
		);
		await expect(summary).toContainText('Peak: 101.15K tokens');
		await expect(
			page.locator('.usage-breakdown tbody tr').first(),
		).toContainText('549.87K');
		await expect(summary).toContainText('$2.78');
		await expect(page.locator('.usage-breakdown tbody tr')).toHaveCount(5);
		await snapshot('activity');
		await button('7 days').click();
		const days = page.locator('.usage-lines button');
		await expect(days).toHaveCount(7);
		await days.last().focus();
		await page.keyboard.press('Home');
		await expect(days.first()).toBeFocused();
		await expect(page.locator('.usage-daily .usage-caption')).toContainText(
			'No report',
		);
		await snapshot('missing');
		await button('Turns').click();
		await snapshot('turns');
		await button('Estimate').click();
		await snapshot('estimate');
		await button('Tokens').click();
		await button('30 days').click();
		await button('Anthropic').click();
		await expect(button('Model')).toHaveAttribute('aria-pressed', 'true');
		await snapshot('models');
		await page.getByRole('button', {name: /claude-sonnet-5-5/}).click();
		await expect(button('Thread')).toHaveAttribute('aria-pressed', 'true');
		await snapshot('threads');
		await page
			.getByRole('combobox', {name: 'Provider', exact: true})
			.selectOption({label: 'All providers'});
		await setTheme(page, 'light');
		await snapshot('light');
		await page.setViewportSize({width: 640, height: 740});
		await expect(page.locator('.usage-breakdown')).toBeVisible();
		expect(
			await page
				.locator('.dialog-body')
				.evaluate(el => el.scrollWidth <= el.clientWidth),
		).toBe(true);
		await snapshot('narrow');
		await page.setViewportSize(size);
		await button('History on').click();
		await snapshot('controls');
		await button('Pause history').click();
		await button('History paused').click();
		await button('Clear history').click();
		await snapshot('clear');
		await button('Confirm clear').click();
		await expect(button('Enable history')).toBeVisible();
		await button('Thread usage').click();
		await expect(page.locator('.usage-turns tbody tr')).toHaveCount(6);
		await page.keyboard.press('Escape');
		await expect(button('usage and stats')).toBeFocused();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
