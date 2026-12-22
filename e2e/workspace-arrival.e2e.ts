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
import {openProjectFolder, openProjectFolderButton} from './qa/open-folder';
import {openRuntimeSettings} from './qa/runtime-settings';
import {visibleTextContrast} from './qa/ui-contrast';

let work: string;
let app: ElectronApplication;
let page: Page;

const message = () => page.getByRole('textbox', {name: 'message', exact: true});

test.beforeEach(async ({}, testInfo) => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-arrival-')));
	const root = path.join(work, 'project');
	const cli = path.join(work, 'nanocoder', 'dist', 'cli.js');
	mkdirSync(path.dirname(cli), {recursive: true});
	mkdirSync(root);
	writeFileSync(
		path.join(work, 'nanocoder', 'package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	const scenario = testInfo.title.includes('no provider')
		? 'wizard-empty'
		: 'start-models';
	writeFileSync(path.join(root, '.fake-nanocoder'), scenario);
	writeFileSync(path.join(path.dirname(cli), '.fake-nanocoder'), scenario);
	copyFileSync(
		'source/main/nanocoder/fixtures/fake-control-nanocoder.mjs',
		cli,
	);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
	await app.evaluate(({dialog}, root) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [root],
		})) as typeof dialog.showOpenDialog;
	}, root);
	if (testInfo.title.includes('standalone')) {
		await expect(message()).toBeEnabled();
		return;
	}
	await openProjectFolder(page, root);
	const ready = page.getByRole('status', {name: 'project trust feedback'});
	if (await ready.isVisible()) {
		await ready.getByRole('button', {name: 'dismiss notice'}).click();
		await expect(ready).toHaveCount(0);
	}
});

test.afterEach(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

// How far the composer block sits from the stream's middle, and whether the stage stays below it.
const layout = () =>
	page.locator('main.shell-stream').evaluate(stream => {
		const box = stream.getBoundingClientRect();
		const footer = stream
			.querySelector('.shell-conversation-footer')
			?.getBoundingClientRect();
		const stage = [...stream.querySelectorAll('.shell-stage > button')].map(
			el => el.getBoundingClientRect(),
		);
		if (!footer) return null;
		return {
			offCentre: Math.round(
				Math.abs(footer.top - box.top - (box.bottom - footer.bottom)),
			),
			clear: stage.every(
				item => item.top >= footer.bottom && item.bottom <= box.bottom,
			),
		};
	});

test('a clean launch lands on a standalone empty thread with Threads above Projects and no project-only tools', async () => {
	await expect(page.getByRole('region', {name: 'get started'})).toHaveCount(0);
	const stream = page.locator('main.shell-stream');
	await expect(stream).toHaveAttribute('data-composer-placement', 'centred');
	await expect(
		page.getByRole('heading', {name: 'What should we work on?', exact: true}),
	).toBeVisible();
	await expect(page.locator('canvas.arrival-halftone')).toHaveAttribute(
		'data-motion',
		'still',
	);
	await expect(page.locator('.arrival-backdrop .halftone-cross')).toHaveCount(
		4,
	);
	await expect.poll(layout).toEqual({offCentre: 0, clear: true});
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(
		page.getByRole('button', {name: 'Toggle workbench', exact: true}),
	).toHaveCount(0);

	const threadsHeading = page
		.getByRole('region', {name: 'projects'})
		.getByRole('heading', {name: 'Threads', exact: true});
	const projectsHeading = page
		.getByRole('region', {name: 'projects'})
		.getByRole('heading', {name: 'Projects', exact: true});
	const threadsBox = await threadsHeading.boundingBox();
	const projectsBox = await projectsHeading.boundingBox();
	if (!threadsBox || !projectsBox)
		throw new Error('Missing sidebar headings for standalone arrival');
	expect(threadsBox.y).toBeLessThan(projectsBox.y);
	await expect(page.locator('.standalone-section .threads-count')).toHaveCount(
		0,
	);
	await expect(
		page.getByRole('button', {
			name: 'Archived standalone threads',
			exact: true,
		}),
	).toBeVisible();
	await expect(openProjectFolderButton(page)).toHaveAttribute(
		'data-empty',
		'true',
	);

	await expect(
		page.getByRole('combobox', {
			name: 'Workspace for this thread',
			exact: true,
		}),
	).toHaveText('Standalone');
	await expect(
		page
			.getByRole('main', {name: 'conversation workspace'})
			.getByRole('button', {name: 'Open a project folder', exact: true}),
	).toBeEnabled();

	await page.getByRole('button', {name: 'Add attachment'}).click();
	await expect(
		page.getByRole('button', {name: 'Attach picture', exact: true}),
	).toBeVisible();
	await expect(
		page.getByRole('button', {name: 'Attach file', exact: true}),
	).toHaveCount(0);
	await page.keyboard.press('Escape');

	await page.getByRole('button', {name: 'Thread details', exact: true}).click();
	const details = page.getByRole('dialog', {
		name: 'Thread details',
		exact: true,
	});
	await expect(details).toContainText('Standalone');
	await expect(details).not.toContainText(path.join(work, 'profile'));
	await expect(
		details.getByRole('heading', {name: 'Checkpoints', exact: true}),
	).toHaveCount(0);
	await page.keyboard.press('Escape');

	const runtimePanel = await openRuntimeSettings(page);
	await expect(runtimePanel).toContainText('Standalone (no project folder)');
	await expect(runtimePanel).not.toContainText(path.join(work, 'profile'));
	await page.keyboard.press('Escape');
	await expect(
		page.getByRole('dialog', {name: 'settings', exact: true}),
	).toHaveCount(0);

	for (const theme of ['dark', 'light'] as const) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
});

test('switching between standalone and a folder preserves unsent drafts in each workspace', async () => {
	await message().fill('draft kept in standalone');
	await openProjectFolder(page, path.join(work, 'project'));
	await expect(message()).toHaveValue('');
	await message().fill('draft kept in folder');

	const scopeSelect = page.getByRole('combobox', {
		name: 'Workspace for this thread',
		exact: true,
	});
	await expect(scopeSelect).toHaveText('project');
	await scopeSelect.click();
	await page.getByRole('option', {name: 'Standalone', exact: true}).click();
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(message()).toHaveValue('draft kept in standalone');

	await scopeSelect.click();
	await page.getByRole('option', {name: /project/}).click();
	await expect(page.locator('.shell-breadcrumb')).toHaveCount(0);
	await expect(message()).toHaveValue('draft kept in folder');
});
