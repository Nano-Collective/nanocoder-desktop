import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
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
import {openFolderFromPalette} from './qa/open-folder';
import {turnEnded} from './qa/turn-state';
import {visibleTextContrast} from './qa/ui-contrast';

const work = realpathSync.native(
	mkdtempSync(path.join(tmpdir(), 'nd-follow-up-e2e-')),
);
const fakeCli = path.join(work, 'nanocoder', 'dist', 'cli.js');
let app: ElectronApplication;
let page: Page;

function project(name: string, mode?: string): string {
	const dir = path.join(work, name);
	mkdirSync(dir);
	if (mode) writeFileSync(path.join(dir, '.fake-nanocoder'), mode);
	return dir;
}

async function openFolder(folder: string): Promise<void> {
	await app.evaluate(({dialog}, picked) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [picked],
		})) as typeof dialog.showOpenDialog;
	}, folder);
	await openFolderFromPalette(page, folder, 'opened');
}

const input = () => page.getByRole('textbox', {name: 'message'});
const cards = () => page.locator('.approval-dialog');
const followUpRegion = () =>
	page.getByRole('region', {name: 'queued follow-up'});
const conversation = () => page.getByRole('list', {name: 'Conversation'});

test.beforeAll(async () => {
	mkdirSync(path.dirname(fakeCli), {recursive: true});
	writeFileSync(
		path.join(work, 'nanocoder', 'package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	copyFileSync('source/main/nanocoder/fixtures/fake-nanocoder.mjs', fakeCli);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: fakeCli,
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
	expect(page.url()).toMatch(/^app:\/\/renderer\//);
});

test.afterAll(async () => {
	await app?.close();
	rmSync(work, {recursive: true, force: true});
});

test('queueing a follow-up during a running turn sends it once on natural completion without clobbering the draft', async () => {
	await openFolder(project('queue-auto'));
	await input().fill('first turn prompt');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(cards()).toHaveCount(1);

	await input().fill('queued follow-up once');
	await input().press('Enter');

	await expect(input()).toHaveValue('');
	await expect(followUpRegion()).toBeVisible();
	await expect(followUpRegion()).toHaveAttribute('data-status', 'armed');
	await expect(followUpRegion()).toContainText('queued');
	await expect(followUpRegion()).toContainText('queued follow-up once');
	await expect(
		followUpRegion().getByRole('button', {name: 'send queued follow-up'}),
	).toBeDisabled();
	await expect(
		followUpRegion().getByRole('button', {name: 'remove queued follow-up'}),
	).toBeEnabled();

	for (const theme of ['dark', 'light']) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});

	// A separate draft typed while the follow-up is queued must stay untouched when auto-send fires.
	await input().fill('keep this separate draft');

	await cards().getByRole('button', {name: 'Allow', exact: true}).click();
	// Turn 2 (the queued follow-up) starts and pauses at its own approval card.
	await expect(conversation()).toContainText('queued follow-up once');
	await expect(followUpRegion()).toHaveCount(0);
	await expect(input()).toHaveValue('keep this separate draft');
	await expect(cards()).toHaveCount(1);

	await cards().getByRole('button', {name: 'Allow', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();
	await expect(
		conversation()
			.getByRole('listitem')
			.filter({hasText: 'queued follow-up once'}),
	).toHaveCount(1);
	await expect(input()).toHaveValue('keep this separate draft');
	await input().fill('');
});

test('cancelling a running turn holds the queued follow-up until explicitly sent', async () => {
	await openFolder(project('queue-cancel'));
	await input().fill('turn to cancel');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(cards()).toHaveCount(1);

	await input().fill('held after cancel prompt');
	await input().press('Enter');
	await expect(followUpRegion()).toHaveAttribute('data-status', 'armed');

	await page.getByRole('button', {name: 'cancel turn', exact: true}).click();
	await expect(cards()).toHaveCount(0);
	await expect(followUpRegion()).toBeVisible();
	await expect(followUpRegion()).toHaveAttribute('data-status', 'held');
	await expect(followUpRegion()).toContainText('held');
	await expect(followUpRegion()).toContainText('held after cancel prompt');
	await expect(conversation()).not.toContainText('held after cancel prompt');
	await expect(
		followUpRegion().getByRole('button', {name: 'send queued follow-up'}),
	).toBeEnabled();

	for (const theme of ['dark', 'light']) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});

	await followUpRegion()
		.getByRole('button', {name: 'send queued follow-up'})
		.click();
	await expect(followUpRegion()).toHaveCount(0);
	await expect(conversation()).toContainText('held after cancel prompt');
	await expect(cards()).toHaveCount(1);
	await cards().getByRole('button', {name: 'Allow', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();
});

test('renderer reload keeps a queued follow-up held in main memory and never writes it to SQLite', async () => {
	const sentinel = 'FOLLOW_UP_MEMORY_ONLY_SENTINEL_70_NEVER_PERSIST';
	const root = project('queue-reload-privacy');
	await openFolder(root);
	await input().fill('turn before reload');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(cards()).toHaveCount(1);

	await input().fill(sentinel);
	await input().press('Enter');
	await expect(followUpRegion()).toHaveAttribute('data-status', 'armed');
	await expect(followUpRegion()).toContainText(sentinel);

	// Reload the renderer; main detaches and holds the queued follow-up instead of dropping or auto-sending it.
	await page.reload();
	await openFolder(root);
	await expect(followUpRegion()).toBeVisible();
	await expect(followUpRegion()).toHaveAttribute('data-status', 'held');
	await expect(followUpRegion()).toContainText(sentinel);
	await expect(conversation()).not.toContainText(sentinel);

	// Verify raw SQLite and WAL/SHM bytes never contain the follow-up sentinel.
	const profile = path.join(work, 'profile');
	const files = readdirSync(profile).filter(name =>
		/^desktop\.sqlite(?:-(?:wal|shm))?$/.test(name),
	);
	expect(files).toContain('desktop.sqlite');
	for (const name of files) {
		const bytes = readFileSync(path.join(profile, name));
		expect(bytes.includes(sentinel)).toBe(false);
	}

	await followUpRegion()
		.getByRole('button', {name: 'remove queued follow-up'})
		.click();
	await expect(followUpRegion()).toHaveCount(0);
});

test('ArrowUp and ArrowDown recall earlier user prompts on an empty draft and exit on edit', async () => {
	await openFolder(project('prompt-history', 'reported-usage'));
	for (const prompt of ['first recalled prompt', 'second recalled prompt']) {
		await input().fill(prompt);
		await page.getByRole('button', {name: 'send', exact: true}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(conversation()).toContainText(prompt);
	}

	await input().focus();
	await expect(input()).toHaveValue('');

	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt');

	await input().press('ArrowUp');
	await expect(input()).toHaveValue('first recalled prompt');

	// At the oldest entry, another ArrowUp stays on it.
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('first recalled prompt');

	await input().press('ArrowDown');
	await expect(input()).toHaveValue('second recalled prompt');

	// Stepping past the newest entry restores the empty draft.
	await input().press('ArrowDown');
	await expect(input()).toHaveValue('');

	// Editing a recalled prompt exits history browsing.
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt');
	await input().type(' edited');
	await expect(input()).toHaveValue('second recalled prompt edited');
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt edited');
});
