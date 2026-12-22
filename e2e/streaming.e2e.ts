import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
	type ElectronApplication,
	expect,
	type Page,
	test,
} from '@playwright/test';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolder} from './qa/open-folder';
import {turnEnded} from './qa/turn-state';
import {openWorkbenchTab} from './qa/workbench';

const root = path.resolve(import.meta.dirname, '..');
let work: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-stream-')));
	const fakeCli = path.join(work, 'nanocoder/dist/cli.js');
	const project = path.join(work, 'project');
	mkdirSync(path.dirname(fakeCli), {recursive: true});
	mkdirSync(project);
	writeFileSync(path.join(project, '.fake-nanocoder'), 'streaming');
	writeFileSync(
		path.join(work, 'nanocoder/package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	copyFileSync(
		path.join(root, 'source/main/nanocoder/fixtures/fake-nanocoder.mjs'),
		fakeCli,
	);
	app = await electron.launch({
		cwd: root,
		args: [root, `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: fakeCli,
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
	expect(page.url()).toMatch(/^app:\/\/renderer\//);
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
		dialog.showMessageBox = (async () => ({
			response: 0,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	}, project);
	await app.evaluate(({clipboard}) => {
		Object.assign(globalThis, {fixtureClipboard: ''});
		clipboard.writeText = async text => {
			Object.assign(globalThis, {fixtureClipboard: text});
		};
	});
	await openProjectFolder(page, project);
});

test.afterEach(async () => {
	try {
		await app?.close();
	} finally {
		rmSync(work, {recursive: true, force: true});
	}
});

test('transcript follows only at the end and copies exact message and fence text', async () => {
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	const scroller = page.getByRole('region', {
		name: 'conversation',
		exact: true,
	});
	const atEnd = () =>
		scroller.evaluate(
			element =>
				element.scrollHeight - element.scrollTop - element.clientHeight <= 2,
		);
	const itemCount = () =>
		page
			.locator('.gate-message-agent p')
			.filter({hasText: /^item \d+$/})
			.count();
	const scrollBack = async () => {
		const top = await scroller.evaluate(element => element.scrollTop);
		await scroller.hover();
		await page.mouse.wheel(0, -1400);
		await expect
			.poll(() => scroller.evaluate(element => element.scrollTop))
			.toBeLessThan(top);
	};
	const advance = (index: number) =>
		writeFileSync(path.join(work, 'project', '.fake-stream-' + index), '');
	writeFileSync(path.join(work, 'project', '.fake-step-stream'), '');
	const prompt = 'follow and copy fixture';
	await input.fill(prompt);
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect.poll(itemCount).toBeGreaterThanOrEqual(20);
	await expect(scroller).toHaveCSS('scrollbar-width', 'none');
	await expect.poll(atEnd).toBe(true);
	const firstAgentRow = await page
		.locator('.gate-message-agent')
		.elementHandle();
	await expect.poll(itemCount).toBe(60);
	expect(await firstAgentRow?.evaluate(element => element.isConnected)).toBe(
		true,
	);

	await scrollBack();
	const latest = page.getByRole('button', {name: 'latest', exact: true});
	await expect(latest).toBeVisible();
	const viewport = await scroller.boundingBox();
	const jump = await latest.boundingBox();
	expect(jump?.y).toBeGreaterThanOrEqual(
		(viewport?.y ?? 0) + (viewport?.height ?? 0) - 1,
	);
	const readingPosition = await scroller.evaluate(element => element.scrollTop);
	advance(60);
	await expect.poll(itemCount).toBe(120);
	expect(await scroller.evaluate(element => element.scrollTop)).toBe(
		readingPosition,
	);
	await input.focus();
	await latest.click();
	await expect.poll(atEnd).toBe(true);
	await expect(input).toBeFocused();
	await expect(latest).toHaveCount(0);
	advance(120);
	await expect.poll(itemCount).toBe(180);
	await expect.poll(atEnd).toBe(true);

	await scrollBack();
	await expect(latest).toBeVisible();
	await latest.focus();
	await page.keyboard.press('Enter');
	advance(180);
	await expect.poll(atEnd).toBe(true);
	await expect(scroller).toBeFocused();
	await expect(latest).toHaveCount(0);
	await expect(turnEnded(page)).toBeVisible();

	// The resize observer can run before the scroll event from the same frame.
	const previousTop = await scroller.evaluate(
		element =>
			new Promise<number>(resolve =>
				requestAnimationFrame(() => {
					element.scrollTop -= 100;
					const top = element.scrollTop;
					const extra = document.createElement('div');
					extra.id = 'stream-growth-fixture';
					extra.style.height = '120px';
					element.querySelector('.technical-gate')?.append(extra);
					resolve(top);
				}),
			),
	);
	await expect(latest).toBeVisible();
	expect(await scroller.evaluate(element => element.scrollTop)).toBe(
		previousTop,
	);
	await page
		.locator('#stream-growth-fixture')
		.evaluate(element => element.remove());
	await latest.click();
	await expect.poll(atEnd).toBe(true);

	for (const size of [
		{width: 840, height: 650},
		{width: 1240, height: 900},
	]) {
		await page.setViewportSize(size);
		await expect.poll(atEnd).toBe(true);
		await expect(latest).toHaveCount(0);
	}
	await input.fill(Array.from({length: 8}, () => 'fixture draft').join('\n'));
	await expect.poll(atEnd).toBe(true);
	await openWorkbenchTab(page, 'terminal');
	await expect(page.locator('#workbench-panel-terminal')).toBeVisible();
	await expect.poll(atEnd).toBe(true);
	await page
		.getByRole('button', {name: 'close terminal panel', exact: true})
		.click();
	await input.fill('');
	await expect.poll(atEnd).toBe(true);
	await scroller.hover();
	await page.mouse.wheel(0, -1400);
	await expect(latest).toBeVisible();
	await latest.focus();
	await page.keyboard.press('End');
	await expect.poll(atEnd).toBe(true);
	await expect(scroller).toBeFocused();
	await expect(latest).toHaveCount(0);

	const copyMessage = page.getByRole('button', {
		name: 'copy text',
		exact: true,
	});
	await expect(copyMessage).toHaveCount(2);
	const toast = page.locator('.overlay-toast');
	const first = copyMessage.first();
	await first.scrollIntoViewIfNeeded();
	await expect(latest).toBeVisible();
	const before = await scroller.boundingBox();
	const button = await first.boundingBox();
	await first.click();
	await expect
		.poll(() => app.evaluate(() => Reflect.get(globalThis, 'fixtureClipboard')))
		.toBe(prompt);
	expect(await scroller.boundingBox()).toEqual(before);
	await expect(first.locator('.lucide-check')).toHaveCount(1);
	expect(await first.boundingBox()).toEqual(button);
	await expect(copyMessage.last().locator('.lucide-check')).toHaveCount(0);
	await expect(toast).toHaveCount(0);
	await expect(first.locator('.lucide-copy')).toHaveCount(1);

	await copyMessage.nth(1).click();
	await expect(copyMessage.nth(1).locator('.lucide-check')).toHaveCount(1);
	const expectedAgent = `${'# streamed fixture\n\n[fixture link](https://fixture.invalid) ![fixture image](https://fixture.invalid/image)\n\n<script>fixture</script>\n\n```ts\nconst fakeFixture = 67;\n```\n\n'}${Array.from(
		{length: 300},
		(_, index) => `item ${index + 1}\n\n`,
	).join('')}`;
	expect(
		await app.evaluate(
			() =>
				(globalThis as unknown as {fixtureClipboard: string}).fixtureClipboard,
		),
	).toBe(expectedAgent);
	await expect(toast).toHaveCount(0);

	const copyCode = page.getByRole('button', {name: 'copy code', exact: true});
	await expect(copyCode).toHaveCount(1);
	await copyCode.focus();
	await page.keyboard.press('Enter');
	await expect(copyCode.locator('.lucide-check')).toHaveCount(1);
	await expect(copyCode).toBeFocused();
	await expect(toast).toHaveCount(0);
	expect(
		await app.evaluate(
			() =>
				(globalThis as unknown as {fixtureClipboard: string}).fixtureClipboard,
		),
	).toBe('const fakeFixture = 67;\n');

	const firstUserRow = await page.locator('.gate-message-user').elementHandle();
	await page.getByRole('button', {name: 'new thread', exact: true}).click();
	await expect(
		page.getByRole('textbox', {name: 'message', exact: true}),
	).toBeFocused();
	await input.fill('different thread fixture');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect.poll(itemCount).toBeGreaterThanOrEqual(20);
	await expect.poll(atEnd).toBe(true);
	expect(await firstUserRow?.evaluate(element => element.isConnected)).toBe(
		false,
	);
	await page
		.locator('.thread-row')
		.filter({hasText: prompt})
		.locator('.thread-open')
		.click();
	await expect(page.locator('.gate-message-user')).toContainText(prompt);
	await expect.poll(atEnd).toBe(true);
	await expect(
		page.locator('.gate-message-user .stream-plain').first(),
	).toHaveText(prompt);
});
