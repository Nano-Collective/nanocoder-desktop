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
import {openWorkbenchTab, workbenchToggle} from './qa/workbench';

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

test('standalone workbench reuses the launcher, keeps side chats and gates folder tools', async () => {
	const toggle = page.getByRole('button', {name: 'Toggle workbench'});
	await message().fill('unsent note');
	await toggle.click();
	const panel = page.locator('.shell-workbench');
	const launch = panel.locator('.launch-actions');
	await expect(launch.locator('button > span')).toHaveText([
		'Browser',
		'Terminal',
		'Files',
		'Changes',
		'Pull requests',
		'Subagents',
		'Side chat',
	]);
	for (const name of [
		'Browser',
		'Terminal',
		'Files',
		'Changes',
		'Pull requests',
	]) {
		await expect(
			launch.getByRole('button', {name, exact: true}),
		).toBeDisabled();
	}
	await expect(panel.locator('.palette-search')).toHaveCount(0);
	await launch.getByText('Subagents').click();
	await expect(panel.getByRole('tabpanel')).toContainText('No subagents');
	await panel.getByRole('button', {name: 'New tab', exact: true}).click();
	await launch.getByText('Side chat').click();
	const side = panel.locator('.side-chat');
	const sideInput = side.getByRole('textbox', {name: 'Side chat message'});
	await sideInput.fill('side draft');
	await expect(
		side.getByRole('button', {name: 'mode and project default details'}),
	).toHaveCount(0);
	await side.getByRole('button', {name: 'Add attachment'}).click();
	await expect(
		side.getByRole('button', {name: 'Attach picture'}),
	).toBeVisible();
	await expect(side.getByRole('button', {name: 'Attach file'})).toHaveCount(0);
	await page.keyboard.press('Escape');
	await toggle.click();
	await expect(panel).toBeHidden();
	await expect(message()).toHaveValue('unsent note');
	await toggle.click();
	await expect(sideInput).toHaveValue('side draft');
	await side.getByRole('button', {name: 'Send side chat'}).click();
	await expect(side.getByText('side draft', {exact: true})).toBeVisible();
	await expect(sideInput).toHaveValue('');
	await expect(message()).toHaveValue('unsent note');
	await panel.getByRole('button', {name: 'New tab', exact: true}).click();
	await toggle.click();
	await resize(820, 640);
	await toggle.click();
	await panel.getByRole('button', {name: 'back to chat'}).click();
	await expect(toggle).toBeFocused();
	await toggle.click();
	await panel.getByRole('button', {name: 'Open a project folder'}).click();
	await expect(page.locator('.shell-breadcrumb')).toHaveCount(0);
	await expect(panel).toBeHidden();
	await toggle.click();
	await expect(launch.locator('button:enabled')).toHaveCount(7);
});

test('a clean launch lands on a standalone empty thread with an empty Workspaces list and no project-only tools', async () => {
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
	await expect(page.locator('.shell-breadcrumb')).toHaveText('standalone');
	await expect(
		page.getByRole('button', {name: 'Toggle workbench', exact: true}),
	).toBeVisible();

	await expect(
		page.getByRole('button', {name: 'Sidebar view: Projects', exact: true}),
	).toBeVisible();
	await expect(page.locator('.standalone-section')).toBeHidden();
	await expect(page.locator('.standalone-section .threads-count')).toHaveCount(
		0,
	);
	await expect(
		page.getByRole('button', {
			name: 'Archived standalone threads',
			exact: true,
		}),
	).toHaveCount(0);
	await page.getByRole('button', {name: 'settings', exact: true}).click();
	await page.getByRole('tab', {name: 'sessions'}).click();
	await expect(
		page.getByRole('region', {name: 'Archived chats'}),
	).toContainText('No archived chats');
	await page.keyboard.press('Escape');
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

test('CHAT-03 opening a folder pauses the standalone draft until the picker is cancelled', async () => {
	await message().fill('draft kept in standalone');
	await app.evaluate(({dialog}) => {
		const state = globalThis as {cancelPicker?: () => void};
		dialog.showOpenDialog = () =>
			new Promise(resolve => {
				state.cancelPicker = () => resolve({canceled: true, filePaths: []});
			});
	});
	await openProjectFolderButton(page).click();
	await expect
		.poll(() => app.evaluate(() => 'cancelPicker' in globalThis))
		.toBe(true);
	await expect(message()).toBeDisabled();
	await app.evaluate(() => {
		(globalThis as {cancelPicker?: () => void}).cancelPicker?.();
	});
	await expect(message()).toBeEditable();
	await expect(message()).toHaveValue('draft kept in standalone');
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
	await expect(page.locator('.shell-breadcrumb')).toHaveText('standalone');
	await expect(message()).toHaveValue('draft kept in standalone');

	await scopeSelect.click();
	await page.getByRole('option', {name: /project/}).click();
	await expect(page.locator('.shell-breadcrumb')).toHaveCount(0);
	await expect(message()).toHaveValue('draft kept in folder');
});

test('the Nano Collective mark stays visible once across the sidebar cycle and narrow drawer', async () => {
	const shell = page.locator('.app-shell[data-sidebar]');
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const logo = shell.locator('.official-logo:visible');
	const src = await logo.getAttribute('src');
	if (!src) throw new Error('Missing workspace logo');
	const checkLogo = async (state: string) => {
		await expect(shell).toHaveAttribute('data-sidebar', state);
		await expect(logo).toHaveCount(1);
		await expect(logo).toHaveAttribute('src', src);
		const mark = await logo.boundingBox();
		const toggle = await shell
			.locator('.shell-rail-toggle:visible')
			.boundingBox();
		if (!mark || !toggle) throw new Error('Expected visible header controls');
		if (state === 'compact') {
			expect(mark.y + mark.height).toBeLessThanOrEqual(toggle.y);
		} else {
			expect(mark.x + mark.width).toBeLessThanOrEqual(toggle.x);
		}
		if (state === 'hidden') {
			const title = await shell.locator('.shell-title-bar').boundingBox();
			if (!title) throw new Error('Expected workspace title');
			expect(toggle.x + toggle.width).toBeLessThanOrEqual(title.x);
		}
	};
	await button('collapse sidebar').click();
	await checkLogo('compact');
	await button('hide sidebar').click();
	await checkLogo('hidden');
	await button('show sidebar').click();
	await checkLogo('compact');
	await button('expand sidebar').click();
	await checkLogo('expanded');
	await resize(680, 600);
	await checkLogo('hidden');
	await button('show sidebar').click();
	await checkLogo('drawer');
	await page.keyboard.press('Escape');
	await checkLogo('hidden');
});

test('sidebar shortcuts preserve a draft, restore the saved layout and dismiss the narrow drawer', async () => {
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const shell = page.locator('.app-shell[data-sidebar]');
	const shortcut =
		process.platform === 'darwin' ? 'Control+Meta+b' : 'Control+b';
	await message().fill('pending changes');
	await expect(button('collapse sidebar')).toHaveAttribute(
		'aria-keyshortcuts',
		process.platform === 'darwin' ? 'Control+Meta+B' : 'Control+B',
	);
	await message().press(shortcut);
	await expect(shell).toHaveAttribute('data-sidebar', 'compact');
	await expect(button('hide sidebar')).toHaveCount(1);
	await message().press(shortcut);
	await expect(shell).toHaveAttribute('data-sidebar', 'hidden');
	await expect(message()).toBeFocused();
	await expect(message()).toHaveValue('pending changes');
	await page.reload();
	await expect(shell).toHaveAttribute('data-sidebar', 'hidden');
	await message().fill('draft after reload');
	await button('show sidebar').click();
	await expect(shell).toHaveAttribute('data-sidebar', 'compact');
	await button('expand sidebar').click();
	await expect(shell).toHaveAttribute('data-sidebar', 'expanded');
	await resize(930, 730);
	await expect(shell).toHaveAttribute('data-sidebar', 'compact');
	await expect(button('Search')).toBeVisible();
	await expect(button('Archived threads')).toHaveCount(0);
	await expect(button('Manage projects')).toHaveCount(0);
	await expect(button('Filter by project or status')).toHaveCount(0);
	await expect(button('Standalone threads')).toBeVisible();
	await expect(button('settings')).toBeVisible();
	await expect(button('usage and stats')).toBeHidden();
	await button('hide sidebar').click();
	await button('show sidebar').click();
	await expect(shell).toHaveAttribute('data-sidebar', 'compact');
	await resize(680, 600);
	await button('show sidebar').click();
	const drawer = page.getByRole('dialog', {name: 'Workspace sidebar'});
	await expect(drawer).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(drawer).toHaveCount(0);
	await expect(button('show sidebar')).toBeFocused();
	await resize(1200, 800);
	await button('expand sidebar').click();
	await expect(shell).toHaveAttribute('data-sidebar', 'expanded');
	await button('settings').click();
	const settings = page.getByRole('dialog', {name: 'settings', exact: true});
	await settings.getByRole('radio', {name: 'Compact'}).click();
	await expect(shell).toHaveAttribute('data-sidebar', 'compact');
	await page.keyboard.press('Escape');
	await button('hide sidebar').click();
	await button('show sidebar').click();
	await expect(shell).toHaveAttribute('data-sidebar', 'compact');
	await button('Standalone threads').click();
	await expect(button('New thread in Standalone')).toBeVisible();
	await button('Show full sidebar').click();
	await expect(shell).toHaveAttribute('data-sidebar', 'expanded');
	await expect(message()).toHaveValue('draft after reload');
});

test('Chat and Changes open and close the project review without losing a follow-up', async () => {
	await message().fill('review this project');
	await message().press('Enter');
	await expect(page.locator('.shell-identity')).toHaveText(
		'review this project',
	);
	await expect(
		page.getByRole('combobox', {name: 'mode for this thread'}),
	).toBeVisible();
	await expect(
		page.getByRole('button', {name: 'Thread details'}),
	).toBeVisible();
	await expect(
		page.getByRole('navigation', {
			name: 'Conversation views',
			includeHidden: true,
		}),
	).toHaveCount(0);
	await message().fill('keep this draft');
	await openWorkbenchTab(page, 'review');
	await expect(page.locator('#workbench-tab-review')).toHaveAttribute(
		'aria-selected',
		'true',
	);
	await workbenchToggle(page).click();
	await expect(page.locator('#workbench-tab-review')).toBeHidden();
	await expect(message()).toHaveValue('keep this draft');
});
