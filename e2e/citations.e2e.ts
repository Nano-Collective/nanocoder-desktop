import {rmSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {launchCapture} from './qa/ui-capture/harness';

test('CHAT-16 assistant text and code can be cited in an existing draft or a fresh side chat', async () => {
	const capture = await launchCapture();
	const {page} = capture;
	const project = capture.project('cite', 'echo-text');
	try {
		await capture.openChatProject(project);
		const input = page.getByRole('textbox', {name: 'message', exact: true});
		await expect(input).toBeEnabled();
		const answer = 'North pier handled 42 of 60 visits.';
		await input.fill(
			`## Harbour traffic\n\n${answer}\n\n\`\`\`ts\nconst total = 42 + 18;\n\`\`\``,
		);
		await input.press('Enter');
		const reply = page.locator('.gate-message-agent .stream-markdown').first();
		await expect(reply.locator('code')).toBeVisible();
		const select = async (selector: string, source = reply) => {
			await source
				.locator(selector)
				.first()
				.evaluate(node => {
					const range = document.createRange();
					range.selectNodeContents(node);
					const selection = window.getSelection();
					selection?.removeAllRanges();
					selection?.addRange(range);
				});
		};
		const cite = page.getByRole('button', {name: 'Cite', exact: true});
		const note = page.getByRole('textbox', {name: 'Optional comment'});
		await input.fill('Show the calculation.');
		const {left, right, y} = await reply
			.locator('p')
			.first()
			.evaluate(node => {
				const range = document.createRange();
				range.selectNodeContents(node);
				const rect = range.getBoundingClientRect();
				return {
					left: rect.left,
					right: rect.right,
					y: rect.y + rect.height / 2,
				};
			});
		await page.mouse.move(left + 1, y);
		await page.mouse.down();
		await page.mouse.move((left + right) / 2, y, {steps: 10});
		await expect
			.poll(() => page.evaluate(() => window.getSelection()?.isCollapsed))
			.toBe(false);
		await expect(cite).toHaveCount(0);
		await page.mouse.move(right - 1, y, {steps: 10});
		await page.mouse.up();
		await expect(cite).toBeVisible();
		expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
			answer,
		);
		await cite.click();
		await note.press('Escape');
		await expect(input).toHaveValue('Show the calculation.');
		await select('p');
		await expect(cite).toBeVisible();
		await cite.click();
		await expect(note).toBeFocused();
		await note.fill('Use both pier counts.');
		await note.press('Enter');
		const link = page.getByRole('button', {
			name: `Show cited passage: ${answer}`,
		});
		await expect(link).toBeVisible();
		await expect(input).toHaveValue(
			'Show the calculation. ❝ Use both pier counts. ✎',
		);
		await link.click();
		await expect
			.poll(() => page.evaluate(() => CSS.highlights.has('cited-passage')))
			.toBe(true);
		await page.getByRole('button', {name: 'Edit citation comment'}).click();
		await note.fill('Explain this.');
		await note.press('Enter');
		await expect(input).toHaveValue('Show the calculation. ❝ Explain this. ✎');
		await input.press('ControlOrMeta+s');
		await expect(input).toHaveValue('');
		await input.press('ControlOrMeta+s');
		await expect(input).toHaveValue('Show the calculation. ❝ Explain this. ✎');
		await input.press('End');
		await input.press('Backspace');
		await expect(input).toHaveValue('Show the calculation. ');
		await select('code');
		await cite.click();
		await note.press('Escape');
		await expect(input).toHaveValue('Show the calculation. ');
		await input.fill('Before after');
		await input.press('Home');
		for (let i = 0; i < 6; i++) await input.press('ArrowRight');
		await select('p');
		await cite.click();
		await note.press('Enter');
		await expect(input).toHaveValue(`Before ❝ ${answer} ✎ after`);
		await input.pressSequentially('!');
		await expect(input).toHaveValue(`Before ❝ ${answer} ✎! after`);
		await input.fill('Show the calculation. ');
		await select('p');
		await cite.click();
		await note.fill('Use both pier counts.');
		await note.press('ControlOrMeta+Enter');
		await expect(
			page.locator('.gate-message-agent .stream-markdown').last(),
		).toContainText(`Show the calculation. “${answer}”: Use both pier counts.`);
		await select('code');
		await page.getByRole('button', {name: 'Ask in side chat'}).click();
		const side = page.getByRole('textbox', {name: 'Side chat message'});
		await expect(side).toHaveValue(/const total = 42 \+ 18;/);
		await expect(input).toHaveValue('');
		await side.press('End');
		await side.pressSequentially(' Please verify.');
		await side.press('Enter');
		const sideAnswer = page.locator(
			'.side-chat .gate-message-agent .stream-markdown',
		);
		await expect(sideAnswer).toContainText('Please verify.');
		await select('p', sideAnswer);
		await cite.click();
		await note.fill('Confirm the result.');
		await note.press('Enter');
		await expect(side).toHaveValue('❝ Confirm the result. ✎');
		await expect(input).toHaveValue('');
	} finally {
		await capture.app.close();
		rmSync(capture.work, {recursive: true, force: true});
	}
});
