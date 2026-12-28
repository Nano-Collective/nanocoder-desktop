import {rmSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {launchCapture} from './qa/ui-capture/harness';

test('CHAT-05 CHAT-18 SEC-15 HTML preview is inert, keyboard accessible and preserves source', async () => {
	const capture = await launchCapture();
	const {app, page} = capture;
	try {
		const project = capture.project('html-preview', 'echo-text');
		await capture.openProject(project);
		await expect(
			page.locator('button.project-switch'),
		).toHaveAccessibleDescription(project);
		await app.evaluate(({clipboard}) => {
			clipboard.writeText = async text => {
				Reflect.set(globalThis, 'fixtureClipboard', text);
			};
		});
		const requests: string[] = [];
		page.on('request', request => {
			if (request.url().includes('fixture.invalid'))
				requests.push(request.url());
		});
		const html =
			'<section><h2>North pier</h2><p>42 visits</p><img src="https://fixture.invalid/image"><script>window.fixtureRan=true</script></section>\n';
		const input = page.getByRole('textbox', {name: 'message', exact: true});
		await input.fill(`\`\`\`html\n${html}\`\`\``);
		await input.press('Enter');
		const panel = page.locator('.html-panel');
		await expect(panel.locator('pre')).toHaveText(html);
		await panel
			.getByRole('button', {name: 'Preview', exact: true})
			.press('Enter');
		await expect(
			panel.getByRole('heading', {name: 'North pier'}),
		).toBeVisible();
		await expect(panel.locator('iframe, img, script')).toHaveCount(0);
		const expand = panel.getByRole('button', {name: 'Expand HTML preview'});
		await expand.press('Enter');
		const dialog = page.getByRole('dialog', {name: 'HTML preview'});
		await expect(dialog.getByText('42 visits')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).not.toBeVisible();
		await expect(expand).toBeFocused();
		await panel.getByRole('button', {name: 'copy code'}).click();
		await expect
			.poll(() =>
				app.evaluate(() => Reflect.get(globalThis, 'fixtureClipboard')),
			)
			.toBe(html);
		await panel.getByRole('button', {name: 'Code', exact: true}).click();
		await expect(panel.locator('pre')).toHaveText(html);
		expect(requests).toEqual([]);
		expect(await page.evaluate(() => Reflect.has(window, 'fixtureRan'))).toBe(
			false,
		);
	} finally {
		await app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
