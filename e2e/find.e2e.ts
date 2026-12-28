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

const root = path.resolve(import.meta.dirname, '..');
const findKey = process.platform === 'darwin' ? 'Meta+f' : 'Control+f';
const transcriptScope = 'loaded transcript';

interface Session {
	app: ElectronApplication;
	page: Page;
	work: string;
}

// A fresh profile and project. The fake Nanocoder behaves as `mode` says.
async function openSession(mode: string): Promise<Session> {
	const work = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-find-')),
	);
	const project = path.join(work, 'project');
	const cli = path.join(work, 'nanocoder/dist/cli.js');
	mkdirSync(path.dirname(cli), {recursive: true});
	mkdirSync(project);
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
		cli,
	);
	writeFileSync(path.join(project, '.fake-nanocoder'), mode);
	const app = await electron.launch({
		cwd: root,
		args: [root, `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: cli,
			nodePath: process.execPath,
		}),
	});
	const page = await app.firstWindow();
	await page.setViewportSize({width: 1240, height: 900});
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
	await openProjectFolder(page, project);
	return {app, page, work};
}

async function closeSession(session: Session): Promise<void> {
	try {
		await session.app.close();
	} finally {
		rmSync(session.work, {recursive: true, force: true});
	}
}

async function ask(page: Page, text: string): Promise<void> {
	await composer(page).fill(text);
	await page.getByRole('button', {name: 'send', exact: true}).click();
}

function composer(page: Page) {
	return page.getByRole('textbox', {name: 'message', exact: true});
}

function transcriptBar(page: Page) {
	return page.locator('.shell-find-bar .find-bar');
}

function transcriptInput(page: Page) {
	return page.getByRole('searchbox', {
		name: 'find in conversation',
		exact: true,
	});
}

function transcriptStatus(page: Page) {
	return transcriptBar(page).getByRole('status');
}

function highlightState(page: Page) {
	return page.evaluate(() => ({
		match: CSS.highlights.get('find-match')?.size ?? 0,
		active: CSS.highlights.get('find-active')?.size ?? 0,
	}));
}

function highlightNames(page: Page) {
	return page.evaluate(() => ({
		match: CSS.highlights.has('find-match'),
		active: CSS.highlights.has('find-active'),
	}));
}

test('CHAT-05 transcript find follows HTML Code and Preview without retyping', async () => {
	const session = await openSession('echo-text');
	const {page} = session;
	try {
		await ask(
			page,
			'<html><body><p class="marker">North <b>pier</b></p></body></html>',
		);
		await expect(turnEnded(page)).toBeVisible();
		const panel = page.locator('.html-panel');
		const code = panel.getByRole('button', {name: 'Code', exact: true});
		const preview = panel.getByRole('button', {name: 'Preview', exact: true});
		await expect(panel.locator('p')).toHaveText('North pier');
		await composer(page).focus();
		await page.keyboard.press(findKey);
		await transcriptInput(page).fill('North pier');
		await expect(transcriptStatus(page)).toHaveText(
			`1 of 1 · ${transcriptScope}`,
		);
		await expect
			.poll(() => highlightState(page))
			.toEqual({active: 1, match: 0});
		await code.click();
		await expect(transcriptStatus(page)).toHaveText(
			`no matches in ${transcriptScope}`,
		);
		await expect
			.poll(() => highlightState(page))
			.toEqual({active: 0, match: 0});
		await transcriptInput(page).fill('marker');
		await expect(transcriptStatus(page)).toHaveText(
			`1 of 2 · ${transcriptScope}`,
		);
		await expect
			.poll(() => highlightState(page))
			.toEqual({active: 1, match: 1});
		await preview.click();
		await expect(transcriptStatus(page)).toHaveText(
			`1 of 1 · ${transcriptScope}`,
		);
		await expect
			.poll(() => highlightState(page))
			.toEqual({active: 1, match: 0});
	} finally {
		await closeSession(session);
	}
});

test('#72 transcript find searches user, Markdown, tool and folded detail text', async () => {
	test.setTimeout(120_000);
	const session = await openSession('find-transcript');
	const {page} = session;
	try {
		await ask(page, 'zephyr question from the user');
		await expect(turnEnded(page)).toBeVisible();
		const detail = page.locator('[data-find-id$=":tool-content:0"]');
		await expect(page.locator('.stream-markdown h1')).toHaveText(
			'zephyr heading',
		);
		await expect(detail).toBeHidden();

		await composer(page).focus();
		await page.keyboard.press(findKey);
		await expect(transcriptInput(page)).toBeFocused();
		await expect(transcriptStatus(page)).toHaveText(transcriptScope);
		await expect(transcriptBar(page).locator('.find-bar-count')).toHaveCount(0);
		await transcriptInput(page).fill('zephyr');
		await expect(transcriptBar(page).locator('.find-bar-count')).toHaveText(
			'1/7',
		);
		await expect(transcriptStatus(page)).toHaveText(
			`1 of 7 · ${transcriptScope}`,
		);
		await expect.poll(() => highlightState(page)).toMatchObject({active: 1});
		expect((await highlightState(page)).match).toBeGreaterThanOrEqual(1);
		await expect(page.locator('.stream-markdown mark')).toHaveCount(0);

		for (let step = 2; step <= 7; step++) {
			await page.keyboard.press('Enter');
			await expect(transcriptStatus(page)).toHaveText(
				`${step} of 7 · ${transcriptScope}`,
			);
		}
		// The seventh match is in the folded tool output, which opens and comes into view.
		await expect(detail).toBeInViewport();
		await expect
			.poll(() => detail.evaluate(el => el.closest('details')?.open === true))
			.toBe(true);
		await page.keyboard.press('Enter');
		await expect(transcriptStatus(page)).toHaveText(
			`1 of 7 · ${transcriptScope}`,
		);
		await page.keyboard.press('Shift+Enter');
		await expect(transcriptStatus(page)).toHaveText(
			`7 of 7 · ${transcriptScope}`,
		);

		await page.keyboard.press('Escape');
		await expect(transcriptBar(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
		await expect
			.poll(() => highlightNames(page))
			.toEqual({match: false, active: false});

		await page.keyboard.press(findKey);
		await expect(transcriptInput(page)).toBeFocused();
		await transcriptInput(page).fill('zzz-no-such-text');
		await expect(transcriptStatus(page)).toHaveText(
			`no matches in ${transcriptScope}`,
		);
		await expect(
			page.getByRole('button', {name: 'previous match'}),
		).toBeDisabled();
		await expect(page.getByRole('button', {name: 'next match'})).toBeDisabled();
		await page.keyboard.press('Escape');
		await expect(composer(page)).toBeFocused();

		// Phrases crossing Markdown formatting still match and paint one active range.
		await page.keyboard.press(findKey);
		await transcriptInput(page).fill('A zephyr bold');
		await expect(transcriptStatus(page)).toHaveText(
			`1 of 1 · ${transcriptScope}`,
		);
		await expect.poll(() => highlightState(page)).toMatchObject({active: 1});
		await page.keyboard.press('Escape');
		await expect(transcriptBar(page)).toHaveCount(0);
	} finally {
		await closeSession(session);
	}
});
