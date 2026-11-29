import {
	copyFileSync,
	existsSync,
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
let appOpen = false;
let page: Page;
let profile: string;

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

async function closeApp(): Promise<void> {
	if (!appOpen) return;
	appOpen = false;
	await app.close();
}

const input = () => page.getByRole('textbox', {name: 'message'});
const cards = () => page.locator('.approval-dialog');
const followUpRegion = () =>
	page.getByRole('region', {name: 'queued follow-up'});
const conversation = () => page.getByRole('list', {name: 'Conversation'});

test.beforeAll(() => {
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
});

test.beforeEach(async () => {
	profile = mkdtempSync(path.join(work, 'profile-'));
	app = await electron.launch({
		args: ['.', `--user-data-dir=${profile}`],
		env: qaEnvironment(process.env, {
			cliPath: fakeCli,
			nodePath: process.execPath,
		}),
	});
	appOpen = true;
	page = await app.firstWindow();
	expect(page.url()).toMatch(/^app:\/\/renderer\//);
});

test.afterEach(closeApp);

test.afterAll(() => {
	rmSync(work, {recursive: true, force: true});
});

test('queueing a follow-up during a running turn sends it once on natural completion without clobbering the draft', async () => {
	await openFolder(project('queue-auto'));
	await input().fill('first turn prompt');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(cards()).toHaveCount(1);

	const removedFollowUp = 'follow-up to remove';
	await input().fill(removedFollowUp);
	await input().press('Enter');
	await expect(input()).toHaveValue('');
	await followUpRegion()
		.getByRole('button', {name: 'remove queued follow-up'})
		.click();
	await expect(followUpRegion()).toHaveCount(0);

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
	await expect(conversation()).not.toContainText(removedFollowUp);
	await expect(
		conversation()
			.getByRole('listitem')
			.filter({hasText: 'queued follow-up once'}),
	).toHaveCount(1);
	await expect(input()).toHaveValue('keep this separate draft');
	await input().fill('');
});

test('short windows keep the composer operable below an approval and queued preview', async () => {
	await page.setViewportSize({width: 800, height: 568});
	await openFolder(project('queue-short-window'));
	await input().fill('turn waiting for approval');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(cards()).toHaveCount(1);

	await input().fill('first queued preview line one line two line three');
	await input().press('Enter');
	await expect(followUpRegion()).toContainText('first queued preview');
	await input().fill('replacement queued prompt');

	const geometry = await page.evaluate(() => {
		const field =
			document.querySelector<HTMLTextAreaElement>('.composer textarea');
		const submit = document.querySelector<HTMLButtonElement>('.composer-send');
		const preview = document.querySelector<HTMLElement>(
			'.composer-followup-text',
		);
		if (!field || !submit || !preview)
			return {
				missing: [
					!field && 'input',
					!submit && 'submit',
					!preview && 'preview',
				],
			};
		const rect = (element: HTMLElement) => {
			const bounds = element.getBoundingClientRect();
			return {top: bounds.top, bottom: bounds.bottom, height: bounds.height};
		};
		const style = getComputedStyle(preview);
		return {
			viewportHeight: window.innerHeight,
			field: rect(field),
			submit: rect(submit),
			previewLines:
				Number.parseFloat(style.maxHeight) /
				Number.parseFloat(style.lineHeight),
		};
	});
	if (!geometry || 'missing' in geometry)
		throw new Error(
			`composer geometry was unavailable: ${JSON.stringify(geometry)}`,
		);
	for (const element of [geometry.field, geometry.submit]) {
		expect(element.top).toBeGreaterThanOrEqual(0);
		expect(element.bottom).toBeLessThanOrEqual(geometry.viewportHeight);
	}
	expect(Math.abs(geometry.previewLines - 3)).toBeLessThan(0.01);
	await expect(
		page.getByRole('button', {name: 'queue follow-up'}),
	).toBeEnabled();
	await page.getByRole('button', {name: 'queue follow-up'}).click();
	await expect(followUpRegion()).toContainText('replacement queued prompt');
	await expect(input()).toHaveValue('');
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

test('renderer reload keeps a queued follow-up held in memory and out of profile files and diagnostics', async () => {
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

	// Check database bytes and the live WAL before shutdown can checkpoint it.
	const database = path.join(profile, 'desktop.sqlite');
	const assertNoSentinel = (file: string) => {
		const bytes = readFileSync(file);
		expect(bytes.includes(sentinel), `sentinel found in ${file}`).toBe(false);
	};
	assertNoSentinel(database);
	if (existsSync(`${database}-wal`)) assertNoSentinel(`${database}-wal`);
	const diagnostics = await page.evaluate(async root => {
		const listed = await window.desktop.listProjects({});
		if (!listed.ok) throw new Error(listed.error.message);
		const active = listed.value.find(project => project.canonicalRoot === root);
		if (!active) throw new Error('The sentinel project was not found');
		const capture = await window.desktop.getDiagnostics({
			projectId: active.id,
		});
		if (!capture.ok) throw new Error(capture.error.message);
		if (capture.value.projectId !== active.id)
			throw new Error('Diagnostics were captured for the wrong project');
		return capture.value;
	}, root);
	expect(diagnostics.lines.length).toBeGreaterThan(0);
	expect(JSON.stringify(diagnostics)).not.toContain(sentinel);

	const target = path.join(work, 'queued-follow-up-diagnostics.txt');
	await app.evaluate(({dialog}, filePath) => {
		const showMessageBox = dialog.showMessageBox;
		const showSaveDialog = dialog.showSaveDialog;
		dialog.showMessageBox = (async () => {
			dialog.showMessageBox = showMessageBox;
			return {response: 0, checkboxChecked: false};
		}) as typeof dialog.showMessageBox;
		dialog.showSaveDialog = (async () => {
			dialog.showSaveDialog = showSaveDialog;
			return {canceled: false, filePath};
		}) as typeof dialog.showSaveDialog;
	}, target);
	const exported = await page.evaluate(
		request => window.desktop.exportDiagnostics(request),
		{projectId: diagnostics.projectId, snapshotId: diagnostics.id},
	);
	expect(exported).toEqual({ok: true, value: {status: 'exported'}});
	const contents = readFileSync(target, 'utf8');
	expect(contents).toBe(diagnostics.lines.join('\n'));
	expect(contents).not.toContain(sentinel);

	// Chromium keeps profile files locked on Windows until the app exits.
	await closeApp();
	const scanProfile = (dir: string) => {
		for (const entry of readdirSync(dir, {withFileTypes: true})) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) scanProfile(file);
			else if (entry.isFile()) assertNoSentinel(file);
		}
	};
	scanProfile(profile);
});

test('switching threads while a turn finishes holds the queued follow-up on return instead of auto-sending', async () => {
	const root = project('queue-switch-hold', 'streaming');
	await openFolder(root);
	// Create a second thread to switch to while thread 1 runs.
	await page.getByRole('button', {name: 'new thread', exact: true}).click();
	await page.getByRole('button', {name: /keep as new thread draft/i}).click();
	const rail = page.getByRole('region', {name: 'project threads'});
	const threadButtons = rail.locator('.thread-open');
	await expect(threadButtons).toHaveCount(2);

	// Run a streaming turn on the active thread and queue an armed follow-up.
	await input().fill('turn while switching away');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(
		rail.locator('.thread-open[aria-current="true"]'),
	).toHaveAttribute('aria-label', /running/i);
	const runningThreadId = await rail
		.locator('.thread-row[data-selected="true"]')
		.getAttribute('data-thread-id');
	expect(runningThreadId).toBeTruthy();

	await input().fill('must stay held after thread switch');
	await input().press('Enter');
	await expect(followUpRegion()).toHaveAttribute('data-status', 'armed');

	// Switch to the other thread before the streaming turn finishes.
	await rail
		.locator('.thread-row[data-selected="false"] .thread-open')
		.first()
		.click();
	await expect(followUpRegion()).toHaveCount(0);

	// Wait until the background streaming turn finishes, then switch back.
	const backgroundButton = rail.locator(
		`.thread-row[data-thread-id="${runningThreadId}"] .thread-open`,
	);
	await expect(backgroundButton).toHaveAttribute('aria-label', /ready/i, {
		timeout: 15_000,
	});
	await backgroundButton.click();
	await expect(followUpRegion()).toBeVisible();
	await expect(followUpRegion()).toHaveAttribute('data-status', 'held');
	await expect(followUpRegion()).toContainText(
		'must stay held after thread switch',
	);
	const actual = await page.evaluate(
		async ({root, threadId}) => {
			const listed = await window.desktop.listProjects({});
			if (!listed.ok) throw new Error(listed.error.message);
			const project = listed.value.find(
				project => project.canonicalRoot === root,
			);
			if (!project || !threadId)
				throw new Error('The running thread was not found');
			return window.desktop.composer.get({projectId: project.id, threadId});
		},
		{root, threadId: runningThreadId},
	);
	expect(actual).toEqual({
		ok: true,
		value: {
			followUp: {status: 'held', text: 'must stay held after thread switch'},
			citations: [],
			stashes: [],
		},
	});
	await expect(conversation()).not.toContainText(
		'must stay held after thread switch',
	);
});

test('ArrowUp and ArrowDown recall earlier user prompts on an empty draft and exit on edit or restore', async () => {
	await page.setViewportSize({width: 1200, height: 780});
	const root = project('prompt-history', 'reported-usage');
	writeFileSync(path.join(root, 'notes.txt'), 'A fixture attachment');
	await openFolder(root);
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

	// Editing a recalled prompt and restoring its original text must not revive history browsing.
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt');
	await input().type(' edited');
	await expect(input()).toHaveValue('second recalled prompt edited');
	for (let i = 0; i < ' edited'.length; i++) await input().press('Backspace');
	await expect(input()).toHaveValue('second recalled prompt');
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt');

	// Adding and removing an attachment ends the walk even without an arrow in between.
	await input().fill('');
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt');
	await page
		.getByRole('button', {name: 'open project files', exact: true})
		.click();
	await page.getByRole('treeitem', {name: 'notes.txt'}).click();
	await page.getByRole('button', {name: 'attach to chat', exact: true}).click();
	await page
		.getByRole('button', {name: 'remove notes.txt', exact: true})
		.click();
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('second recalled prompt');
});
