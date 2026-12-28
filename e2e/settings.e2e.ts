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
import type {DesktopApi} from '@/shared/desktop-api';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolderButton} from './qa/open-folder';

const paletteKey = process.platform === 'darwin' ? 'Meta+k' : 'Control+k';

let work: string;
let app: ElectronApplication;
let page: Page;

async function openSettingsFromFooter() {
	const trigger = page.getByRole('button', {name: 'settings', exact: true});
	await trigger.focus();
	await trigger.click();
	const dialog = page.getByRole('dialog', {name: 'settings', exact: true});
	await expect(dialog).toBeVisible();
	return {trigger, dialog};
}

test.beforeAll(async () => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-settings-')));
	mkdirSync(path.join(work, 'project'));
	mkdirSync(path.join(work, 'nanocoder/dist'), {recursive: true});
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
		path.resolve(
			import.meta.dirname,
			'../source/main/nanocoder/fixtures/fake-nanocoder.mjs',
		),
		path.join(work, 'nanocoder/dist/cli.js'),
	);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: path.join(work, 'nanocoder/dist/cli.js'),
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
	// The workspace mounts after the first-run check, and only then hears project events.
	await expect(openProjectFolderButton(page)).toBeEnabled();
	await app.evaluate(
		({dialog}, root) => {
			dialog.showOpenDialog = (async () => ({
				canceled: false,
				filePaths: [root],
			})) as typeof dialog.showOpenDialog;
		},
		path.join(work, 'project'),
	);
	const added = await page.evaluate(() =>
		(window as unknown as {desktop: DesktopApi}).desktop.addProject({}),
	);
	if (!added.ok || added.value.status !== 'selected')
		throw new Error('Project was not added');
	const opened = await page.evaluate(
		id =>
			(window as unknown as {desktop: DesktopApi}).desktop.openProject({
				projectId: id,
			}),
		added.value.project.id,
	);
	expect(opened).toMatchObject({ok: true, value: {status: 'opened'}});
	await expect(
		page.getByRole('button', {name: 'Toggle workbench', exact: true}),
	).toBeVisible();
});

test.afterAll(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

test('settings opens from the sidebar footer and palette, traps focus and returns it on Escape', async () => {
	const {trigger, dialog} = await openSettingsFromFooter();
	const appearanceTab = dialog.getByRole('tab', {
		name: 'appearance',
		exact: true,
	});
	await appearanceTab.focus();
	await page.keyboard.press('ArrowDown');
	await expect(
		dialog.getByRole('tab', {name: 'projects', exact: true}),
	).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(
		dialog.getByRole('tab', {name: 'browser', exact: true}),
	).toBeFocused();
	await page.keyboard.press('End');
	await expect(
		dialog.getByRole('tab', {name: 'shortcuts', exact: true}),
	).toBeFocused();
	await page.keyboard.press('Home');
	await expect(
		dialog.getByRole('tab', {name: 'profile', exact: true}),
	).toBeFocused();

	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(trigger).toBeFocused();

	const paletteTrigger = page.getByRole('button', {
		name: 'command palette',
		exact: true,
	});
	await paletteTrigger.focus();
	await page.keyboard.press(paletteKey);
	const palette = page.getByRole('dialog', {
		name: 'command palette',
		exact: true,
	});
	await palette.getByRole('combobox').fill('settings');
	await page.keyboard.press('Enter');
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(paletteTrigger).toBeFocused();
});
