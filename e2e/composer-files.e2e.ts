import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {expect, test} from '@playwright/test';
import {launchCapture} from './qa/ui-capture/harness';

test('CHAT-16 @ attaches without sending, and pasted and dropped images open markup only on request', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const project = capture.project('composer-files', 'wait-for-cancel');
	try {
		mkdirSync(path.join(project, 'data'));
		for (const name of ['traffic.csv', 'traffic-summary.csv'])
			writeFileSync(path.join(project, 'data', name), 'pier,visits');
		await capture.openChatProject(project);
		const input = page.getByRole('textbox', {name: 'message', exact: true});
		await expect(input).toBeEnabled();
		await input.pressSequentially('Check @tr');
		const list = page.getByRole('listbox', {name: 'Project files'});
		const options = list.getByRole('option');
		await expect(options).toHaveCount(2);
		await expect(options.first()).toBeInViewport();
		await input.press('Escape');
		await expect(list).not.toBeVisible();
		await expect(input).toHaveValue('Check @tr');
		await input.pressSequentially('a');
		await expect(options).toHaveCount(2);
		await input.evaluate(node =>
			node.dispatchEvent(
				new KeyboardEvent('keydown', {
					key: 'Enter',
					isComposing: true,
					bubbles: true,
				}),
			),
		);
		await expect(input).toHaveValue('Check @tra');
		await input.press('ArrowDown');
		await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
		const selected = await options.nth(1).getAttribute('title');
		await input.press('Enter');
		await expect(input).toHaveValue('Check ');
		await expect(input).toBeFocused();
		await page.getByRole('button', {name: `remove ${selected}`}).click();
		await page.getByRole('button', {name: 'Add attachment'}).click();
		await page.getByRole('button', {name: 'Project files @'}).click();
		await expect(input).toHaveValue('Check @');
		await list.getByRole('option', {name: 'traffic.csv data'}).click();
		await expect(input).toHaveValue('Check ');
		await page.getByRole('button', {name: 'remove data/traffic.csv'}).click();
		await input.fill('Check  later');
		await input.evaluate(node =>
			(node as HTMLTextAreaElement).setSelectionRange(6, 6),
		);
		await input.pressSequentially('@missing');
		await page.getByRole('button', {name: 'Clear search'}).click();
		await expect(input).toHaveValue('Check @ later');
		await list.getByRole('option', {name: 'traffic.csv data'}).click();
		await input.pressSequentially('this');
		await expect(input).toHaveValue('Check this later');
		await page.getByRole('button', {name: 'remove data/traffic.csv'}).click();
		const data = readFileSync(
			'source/renderer/assets/nano-collective-avatar.png',
			'base64',
		);
		for (const kind of ['paste', 'drop']) {
			await input.evaluate(
				(node, {data, kind}) => {
					const transfer = new DataTransfer();
					transfer.items.add(
						new File(
							[Uint8Array.from(atob(data), c => c.charCodeAt(0))],
							'traffic.png',
							{type: 'image/png'},
						),
					);
					const options = {bubbles: true, cancelable: true};
					node.dispatchEvent(
						kind === 'paste'
							? new ClipboardEvent(kind, {...options, clipboardData: transfer})
							: new DragEvent(kind, {...options, dataTransfer: transfer}),
					);
				},
				{kind, data},
			);
			const edit = page.getByRole('button', {name: 'Edit image traffic.png'});
			await expect(edit.locator('img')).toBeVisible();
			await expect(
				page.getByRole('button', {name: 'traffic.png', exact: true}),
			).toBeVisible();
			const markup = page.getByRole('dialog', {name: 'Review image'});
			await expect(markup).not.toBeVisible();
			await edit.click();
			await expect(markup.locator('canvas')).toBeVisible();
			if (kind === 'paste') {
				await markup.getByRole('button', {name: 'Save changes'}).click();
				await expect(markup).not.toBeVisible();
				await expect(edit.locator('img')).toBeVisible();
			} else await page.keyboard.press('Escape');
			await page.getByRole('button', {name: 'remove traffic.png'}).click();
			await expect(edit).toHaveCount(0);
			await expect(input).toHaveValue('Check this later');
		}
		const picker = page.locator('form.composer input[type="file"]');
		await picker.setInputFiles({
			name: 'broken.png',
			mimeType: 'image/png',
			buffer: Buffer.from('not an image'),
		});
		await expect(
			page.getByRole('alert').filter({hasText: 'Cannot open this image'}),
		).toBeVisible();
		await picker.setInputFiles({
			name: 'picked.png',
			mimeType: 'image/png',
			buffer: Buffer.from(data, 'base64'),
		});
		await expect(
			page.getByRole('button', {name: 'Edit image picked.png'}),
		).toBeVisible();
		await expect(input).toHaveValue('Check this later');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
