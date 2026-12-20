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
import {expectValue} from './qa/dropdown';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openRuntimeSettings} from './qa/runtime-settings';

let work: string;
let app: ElectronApplication;
let page: Page;

const message = () => page.getByRole('textbox', {name: 'message', exact: true});
const strip = () =>
	page.getByRole('button', {name: 'Connect a provider', exact: true});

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
	writeFileSync(
		path.join(root, '.fake-nanocoder'),
		testInfo.title.includes('no provider') ? 'wizard-empty' : 'start-models',
	);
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
	await page.getByRole('button', {name: 'open a project folder'}).click();
	await expect(message()).toBeEnabled();
});

test.afterEach(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

async function resize(width: number, height: number) {
	await app.evaluate(
		({BrowserWindow}, size) =>
			BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]),
		[width, height],
	);
	await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
}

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

test('an empty thread centres its draft under one question over a still halftone until the first message', async () => {
	const stream = page.locator('main.shell-stream');
	await expect(stream).toHaveAttribute('data-composer-placement', 'centred');
	await expect(
		page.getByRole('heading', {name: 'What should we work on?', exact: true}),
	).toBeVisible();
	const canvas = page.locator('canvas.arrival-halftone');
	await expect(canvas).toHaveAttribute('data-motion', 'still');
	await expect(canvas).toHaveAttribute('aria-hidden', 'true');
	await expect(page.locator('.arrival-backdrop .halftone-cross')).toHaveCount(
		4,
	);
	await expect(strip()).toHaveCount(0);
	await expect.poll(layout).toEqual({offCentre: 0, clear: true});

	await message().fill('first request');
	await message().press('Enter');
	await expect(
		page.getByRole('heading', {name: 'first request', exact: true}),
	).toBeVisible();
	await expect(stream).toHaveAttribute('data-composer-placement', 'bottom');
	await expect(stream).not.toHaveAttribute('data-stage');
	await expect(page.locator('.shell-stage')).toHaveCount(0);
	await expect(
		page.getByRole('heading', {name: 'What should we work on?'}),
	).toHaveCount(0);
});

test('with no provider yet, the strip opens provider setup and hands focus to the draft once one is added', async () => {
	await app.evaluate(({dialog}) => {
		dialog.showMessageBox = (async options => ({
			response: JSON.stringify(options).includes('count towards usage') ? 1 : 0,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	});
	await expect(strip()).toBeVisible();
	await expect(strip()).toHaveAccessibleDescription(
		'Local or cloud models via Nanocoder',
	);
	await expect(
		page.getByRole('button', {name: '+ Add provider', exact: true}),
	).toBeVisible();
	await expect.poll(layout).toEqual({offCentre: 0, clear: true});
	await resize(640, 560);
	await expect.poll(layout).toMatchObject({clear: true});
	await resize(1240, 900);

	await strip().click();
	const setup = page.getByRole('dialog', {name: 'Add provider'});
	await expect(setup).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(setup).toHaveCount(0);
	await expect(strip()).toBeFocused();

	await strip().press('Enter');
	await setup.getByRole('button', {name: 'OpenAI'}).click();
	const key = setup.getByLabel('API key');
	await key.fill('sample-password');
	await key.press('Enter');
	await expect(setup.getByRole('status')).toContainText(
		'ready with first-default',
	);
	await setup.getByRole('button', {name: 'Done'}).click();
	await expect(setup).toHaveCount(0);
	await expect(strip()).toHaveCount(0);
	await expect(message()).toBeFocused();
	await expectValue(
		page.getByRole('combobox', {name: /^provider for/}),
		'OpenAI',
	);
	await expect(page.locator('canvas.arrival-halftone')).toHaveCount(1);
});

test('the profile row opens settings at the profile and shows the saved name', async () => {
	const row = page.getByRole('button', {name: /profile settings$/});
	await expect(row).toHaveAccessibleName('your profile, profile settings');
	await row.click();
	const dialog = page.getByRole('dialog', {name: 'settings', exact: true});
	await expect(
		dialog.getByRole('tab', {name: 'profile', exact: true}),
	).toHaveAttribute('aria-selected', 'true');
	const name = dialog.getByRole('textbox', {name: 'name', exact: true});
	await name.fill('Ada Lovelace');
	await name.press('Enter');
	await expect(name).toHaveValue('Ada Lovelace');
	await dialog
		.getByRole('radiogroup', {name: 'role'})
		.getByRole('radio', {name: 'researcher'})
		.click();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(row).toBeFocused();
	await expect(row).toHaveAccessibleName(
		'Ada Lovelace, researcher, profile settings',
	);
});

test('the projects heading adds another folder straight from the folder picker', async () => {
	const second = path.join(work, 'second');
	mkdirSync(second);
	writeFileSync(path.join(second, '.fake-nanocoder'), 'start-models');
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
	}, second);
	await page
		.getByRole('button', {name: 'Add a project folder', exact: true})
		.click();
	await expect(
		page.getByRole('button', {name: /project threads for second$/}),
	).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(message()).toBeEnabled();
	await expect(
		page.getByRole('heading', {name: 'What should we work on?', exact: true}),
	).toBeVisible();
});

test('runtime settings say where Nanocoder keeps providers and how to add one', async () => {
	const panel = await openRuntimeSettings(page);
	await expect(
		panel.getByRole('heading', {name: 'Providers and models', exact: true}),
	).toBeVisible();
	await expect(panel).toContainText('The desktop never stores a key.');
	await expect(panel).toContainText('+ Add provider');
	await expect(panel).toContainText('/settings providers');
});
