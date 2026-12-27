import {copyFileSync, rmSync} from 'node:fs';
import path from 'node:path';
import {expect, test} from '@playwright/test';
import {launchCapture} from './qa/ui-capture/harness';

test('CHAT-16 a changed project image must be reviewed again before dispatch', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const project = capture.project('changed-picture', 'wait-for-cancel');
	try {
		const file = path.join(project, 'picture.png');
		copyFileSync('source/renderer/assets/nano-collective-avatar.png', file);
		await capture.openChatProject(project);
		const input = page.getByRole('textbox', {name: 'message', exact: true});
		await input.pressSequentially('Review @picture');
		await page.getByRole('option', {name: /picture\.png/}).click();
		const chip = page.getByRole('button', {name: 'Edit image picture.png'});
		await expect(chip.locator('img')).toBeVisible();
		copyFileSync('source/renderer/assets/providers/requesty.png', file);
		await input.press('Enter');
		await expect(page.getByText(/the image changed/).first()).toBeVisible();
		await expect(chip.locator('img')).toBeVisible();
		await expect(input).toHaveValue('Review ');
		await expect(page.getByText('Working on it.', {exact: true})).toHaveCount(
			0,
		);
		await page.getByRole('button', {name: 'remove picture.png'}).click();
		await input.pressSequentially('@picture');
		await page.getByRole('option', {name: /picture\.png/}).click();
		await expect(chip.locator('img')).toBeVisible();
		await input.press('Enter');
		await expect(
			page.getByRole('button', {name: 'Preview picture.png'}),
		).toBeVisible();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});

test('CHAT-16 a local picture moves from the draft to an expandable sent preview', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const project = capture.project('picture-preview', 'wait-for-cancel');
	try {
		copyFileSync(
			'source/renderer/assets/nano-collective-avatar.png',
			path.join(project, 'picture.png'),
		);
		await capture.openProject(project);
		await expect(
			page.locator('button.project-switch'),
		).toHaveAccessibleDescription(project);
		const input = page.getByRole('textbox', {name: 'message', exact: true});
		await expect(input).toBeEnabled();
		await input.press('ControlOrMeta+p');
		await page.getByRole('treeitem', {name: /picture.png/}).click();
		await page
			.getByRole('button', {name: 'attach to chat', exact: true})
			.click();
		const chip = page.getByRole('button', {name: 'Edit image picture.png'});
		await expect(chip.locator('img')).toBeVisible();
		await input.fill('Review this picture');
		await input.press('Enter');
		const preview = page.getByRole('button', {name: 'Preview picture.png'});
		await expect(preview).toBeVisible();
		await expect(chip).toHaveCount(0);
		await preview.press('Enter');
		const dialog = page.getByRole('dialog', {
			name: 'Image preview: picture.png',
		});
		await expect(dialog.locator('img')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).not.toBeVisible();
		await expect(preview).toBeFocused();
		await page.getByRole('button', {name: 'cancel turn', exact: true}).click();
		await expect(preview).toBeVisible();
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
