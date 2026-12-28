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
	test as base,
	type ElectronApplication,
	expect,
	type Locator,
	type Page,
} from '@playwright/test';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolder} from './qa/open-folder';
import {workbenchToggle} from './qa/workbench';

const mac = process.platform === 'darwin';
const mod = mac ? 'Meta' : 'Control';
const commands = {
	palette: 'K',
	newThread: 'N',
	files: 'Shift+O',
	review: 'Shift+D',
	browser: 'Shift+B',
	terminal: 'Shift+J',
};
const labels = {
	palette: 'command palette',
	newThread: 'new thread',
	files: 'toggle files',
	review: 'toggle changes',
	browser: 'toggle browser',
	terminal: 'toggle terminal',
};

const message = (page: Page) =>
	page.getByRole('textbox', {name: 'message', exact: true});
const palette = (page: Page) =>
	page.getByRole('dialog', {name: 'command palette', exact: true});
const paletteButton = (page: Page) =>
	page.getByRole('button', {name: 'command palette', exact: true});
const newThreadButton = (page: Page) =>
	page.getByRole('button', {name: 'new thread', exact: true});

const terminal = (page: Page) =>
	page.getByRole('region', {name: 'your project terminal', exact: true});
const transcript = (page: Page) =>
	page.getByRole('region', {name: 'conversation', exact: true});
const pressMod = (page: Page, keys: string) =>
	page.keyboard.press(`${mod}+${keys}`);

const test = base.extend({
	page: async ({}, use) => {
		const work = realpathSync.native(
			mkdtempSync(path.join(tmpdir(), 'nd-keyboard-')),
		);
		const project = path.join(work, 'project');
		const cli = path.join(work, 'nanocoder/dist/cli.js');
		let app: ElectronApplication | undefined;
		try {
			mkdirSync(project);
			writeFileSync(path.join(project, 'notes.txt'), 'Keyboard fixture');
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
			app = await electron.launch({
				args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
				env: qaEnvironment(process.env, {
					cliPath: cli,
					nodePath: process.execPath,
				}),
			});
			const page = await app.firstWindow();
			await app.evaluate(({BrowserWindow, dialog}, folder) => {
				BrowserWindow.getAllWindows()[0].setContentSize(1240, 900);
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
			await expect(newThreadButton(page)).toBeEnabled();
			await use(page);
		} finally {
			try {
				await app?.close();
			} finally {
				rmSync(work, {recursive: true, force: true});
			}
		}
	},
});

function shortcutLabel(keys: string): string {
	const key = keys.at(-1);
	if (!mac) return `Ctrl+${keys}`;
	return keys.startsWith('Shift+') ? `⌘⇧${key}` : `⌘${key}`;
}

function shortcutRow(panel: Locator, label: string) {
	return panel.locator('.shortcut-row').filter({
		has: panel.page().getByText(label, {exact: true}),
	});
}

async function expectBindingLabels(panel: Locator) {
	for (const [name, keys] of Object.entries(commands)) {
		await expect(
			shortcutRow(panel, labels[name as keyof typeof labels]).locator('kbd'),
		).toHaveText(shortcutLabel(keys));
	}
}

async function expectWorkspaceBindingLabels(page: Page) {
	const palette = paletteButton(page);
	await expect(palette).toHaveAttribute('aria-keyshortcuts', `${mod}+K`);
	await expect(palette).toHaveAttribute(
		'title',
		`Command palette (${shortcutLabel('K')})`,
	);
	await expect(palette.locator('kbd')).toHaveText(shortcutLabel('K'));
	const newThread = newThreadButton(page);
	await expect(newThread).toHaveAttribute('aria-keyshortcuts', `${mod}+N`);
	await expect(newThread.locator('kbd')).toHaveText(shortcutLabel('N'));
}

async function expectShortcutDialog(page: Page) {
	await transcript(page).focus();
	await page.keyboard.press('?');
	const shortcuts = page.getByRole('dialog', {
		name: 'keyboard shortcuts',
		exact: true,
	});
	await expect(shortcuts).toBeVisible();
	await expectBindingLabels(shortcuts);
	await page.keyboard.press('Escape');
	await expect(shortcuts).toBeHidden();
}

async function exercisePaletteAndNewThread(page: Page) {
	await message(page).focus();
	await pressMod(page, commands.palette);
	await expect(palette(page).getByRole('combobox')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(palette(page)).toBeHidden();
	await expect(message(page)).toBeFocused();

	await message(page).fill('Keyboard fixture draft');
	await pressMod(page, commands.newThread);
	await expect(message(page)).toBeFocused();
	await expect(message(page)).toHaveValue('');
}

async function exercisePanelToggles(page: Page) {
	const toggle = workbenchToggle(page);
	for (const name of ['files', 'review', 'browser'] as const) {
		const label = name === 'review' ? 'Changes' : name;
		const panel = page.getByRole('tabpanel', {name: label, exact: true});
		const tab = page.getByRole('tab', {name: label, exact: true});
		await message(page).focus();
		await pressMod(page, commands[name]);
		await expect(panel).toBeVisible();
		await expect(tab).toHaveAttribute('aria-selected', 'true');
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		const keys = commands[name];
		const title = `Toggle ${label} (${shortcutLabel(keys)})`;
		await expect(toggle).toHaveAttribute('aria-keyshortcuts', `${mod}+${keys}`);
		await expect(toggle).toHaveAttribute('title', title);
		await expect(toggle.locator('kbd')).toHaveText(shortcutLabel(keys));
		await expect(tab).toHaveAttribute('title', title);
		await toggle.click();
		await expect(panel).toBeHidden();

		await toggle.click();
		await expect(panel).toBeVisible();
		await pressMod(page, commands[name]);
		await expect(panel).toBeHidden();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	}

	const terminalHeader = workbenchToggle(page);
	await message(page).focus();
	await pressMod(page, commands.terminal);
	await expect(terminal(page)).toBeVisible();
	await expect(terminalHeader).toHaveAttribute('aria-expanded', 'true');
	await terminalHeader.click();
	await expect(terminal(page)).toBeHidden();
	await terminalHeader.click();
	await expect(terminal(page)).toBeVisible();
	await pressMod(page, commands.terminal);
	await expect(terminal(page)).toBeHidden();
}

test('#74 default shortcuts activate the palette, new thread and the same panels as the header', async ({
	page,
}) => {
	await expectWorkspaceBindingLabels(page);
	await expectShortcutDialog(page);
	await exercisePaletteAndNewThread(page);
	await exercisePanelToggles(page);
});
