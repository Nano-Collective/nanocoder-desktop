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
import {expect, test} from '@playwright/test';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';

const work = realpathSync.native(
	mkdtempSync(path.join(tmpdir(), 'nd-overlays-')),
);
const cli = path.join(work, 'nanocoder/dist/cli.js');
let app: Awaited<ReturnType<typeof electron.launch>>;
const paletteKey = process.platform === 'darwin' ? 'Meta+k' : 'Control+k';

test.beforeAll(async () => {
	mkdirSync(path.dirname(cli), {recursive: true});
	copyFileSync('source/main/nanocoder/fixtures/fake-nanocoder.mjs', cli);
	writeFileSync(
		path.join(work, 'nanocoder/package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	app = await launchApp();
});

function launchApp() {
	const profile = mkdtempSync(path.join(work, 'profile-'));
	return electron.launch({
		args: ['.', `--user-data-dir=${profile}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
}

test.afterAll(async () => {
	await app?.close();
	rmSync(work, {recursive: true, force: true});
});

test('palette shortcut filters, moves selection, runs actions and returns focus', async () => {
	const page = await app.firstWindow();
	const trigger = page.getByRole('button', {name: 'command palette'});
	await trigger.focus();
	await page.keyboard.press(paletteKey);
	const palette = page.getByRole('dialog', {
		name: 'command palette',
		exact: true,
	});
	const input = palette.getByRole('combobox');
	await expect(input).toBeFocused();
	await input.fill('theme');
	await expect(palette.getByRole('option')).toHaveCount(1);
	await expect(
		palette.getByRole('option', {name: /switch to light/}),
	).toBeVisible();
	await input.fill('switch to light');
	await page.keyboard.press('Enter');
	await expect(palette).toBeHidden();
	await expect(trigger).toBeFocused();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await expect(page.getByRole('status', {name: 'notification'})).toContainText(
		'light theme',
	);
	await expect(trigger).toBeFocused();
});

test('Escape closes from every overlay control and the shortcut sheet ignores typing', async () => {
	const page = await app.firstWindow();
	const trigger = page.getByRole('button', {name: 'command palette'});
	await trigger.click();
	const palette = page.getByRole('dialog', {
		name: 'command palette',
		exact: true,
	});
	await palette.getByRole('combobox').fill('keyboard shortcuts');
	await page.keyboard.press('Enter');
	const sheet = page.getByRole('dialog', {
		name: 'keyboard shortcuts',
		exact: true,
	});
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button', {name: 'close keyboard shortcuts'}).focus();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	await expect(trigger).toBeFocused();
	await page.keyboard.press('?');
	await expect(sheet).toBeVisible();
	await page.keyboard.press('Escape');
	await page.keyboard.press(paletteKey);
	await palette.getByRole('combobox').fill('?');
	await expect(sheet).toBeHidden();
	await page.keyboard.press('Escape');
});
