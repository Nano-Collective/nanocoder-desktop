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
import {openProjectFolder, openProjectFolderButton} from './qa/open-folder';
import {openRuntimeSettings} from './qa/runtime-settings';
import {visibleTextContrast} from './qa/ui-contrast';

let work: string;
let app: ElectronApplication;
let page: Page;

const message = () => page.getByRole('textbox', {name: 'message', exact: true});
const strip = () =>
	page.getByRole('button', {name: 'Connect a provider', exact: true});
const findKey = process.platform === 'darwin' ? 'Meta+f' : 'Control+f';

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

	await expect(
		page.getByRole('combobox', {name: /^provider for/}),
	).toBeVisible();
	await message().fill('first request');
	await expect(
		page.getByRole('button', {name: 'send', exact: true}),
	).toBeEnabled();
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

test('CHAT-01 folder cancellation fits between the new thread heading and draft without moving them', async () => {
	const heading = page.getByRole('heading', {name: 'What should we work on?'});
	const form = page.locator('form.composer');
	const before = [await heading.boundingBox(), await form.boundingBox()];
	await app.evaluate(({dialog}) => {
		dialog.showOpenDialog = (async () => ({
			canceled: true,
			filePaths: [],
		})) as typeof dialog.showOpenDialog;
	});
	await openProjectFolderButton(page).click();
	const notice = page.getByRole('status', {name: 'project trust feedback'});
	await expect(notice).toBeVisible();
	const bounds = await notice.boundingBox();
	if (!bounds || !before[0] || !before[1])
		throw new Error('Missing draft geometry');
	expect(bounds.y).toBeGreaterThanOrEqual(before[0].y + before[0].height);
	expect(bounds.y + bounds.height).toBeLessThanOrEqual(before[1].y);
	expect(bounds.x).toBe(before[1].x);
	expect(bounds.width).toBe(before[1].width);
	expect(bounds.height).toBeGreaterThanOrEqual(36);
	await expect(notice).toHaveCSS('font-size', '15px');
	await expect(notice).toHaveText('No folder selected');
	expect([await heading.boundingBox(), await form.boundingBox()]).toEqual(
		before,
	);
	await notice.getByRole('button', {name: 'dismiss notice'}).click();
	await expect(notice).toHaveCount(0);
	expect([await heading.boundingBox(), await form.boundingBox()]).toEqual(
		before,
	);
	await openProjectFolderButton(page).click();
	await expect(notice).toBeVisible();
	expect(await notice.boundingBox()).toEqual(bounds);
});

test('CHAT-01 the outlined open folder action aligns with the saved projects', async () => {
	const button = openProjectFolderButton(page);
	const row = page.locator('.project-navigation-row .project-switch');
	const left = async (selector: string) =>
		page
			.locator(selector)
			.first()
			.evaluate(el => el.getBoundingClientRect().left);
	await expect(row).toBeVisible();
	expect(await left('.projects-open-folder svg')).toBe(
		await left('.project-switch .project-folder-mark svg'),
	);
	await expect(button).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
	const folder = await row.boundingBox();
	const action = await button.boundingBox();
	if (!folder || !action) throw new Error('Missing project row');
	expect(action.y - folder.y - folder.height).toBeGreaterThanOrEqual(12);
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
	await expect(strip()).toBeInViewport({ratio: 1});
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

test('with no provider yet, a short window keeps project notices and the strip in reach below the find bar and a long draft', async () => {
	await expect(strip()).toBeVisible();
	await resize(640, 440);
	await message().fill(
		Array.from({length: 12}, (_, line) => `line ${line + 1}`).join('\n'),
	);
	await message().press(findKey);
	await expect(
		page.getByRole('searchbox', {name: 'find in conversation'}),
	).toBeFocused();
	await expect(message()).toBeInViewport();
	await app.evaluate(({dialog}) => {
		dialog.showOpenDialog = (async () => ({
			canceled: true,
			filePaths: [],
		})) as typeof dialog.showOpenDialog;
	});
	await page
		.getByRole('button', {name: 'Add a project folder', exact: true})
		.click();
	const notice = page.getByRole('status', {name: 'project trust feedback'});
	await expect(notice).toContainText('No folder selected');
	await expect(notice).toBeInViewport({ratio: 1});
	await notice.getByRole('button', {name: 'dismiss notice'}).click();
	await expect(notice).toHaveCount(0);
	const stage = await page.locator('.shell-stage').boundingBox();
	if (!stage) throw new Error('the stage is not laid out');
	await page.mouse.move(stage.x + 8, stage.y + 8);
	await page.mouse.wheel(0, 600);
	await expect(strip()).toBeInViewport({ratio: 1});
	await expect.poll(layout).toMatchObject({clear: true});
	await strip().click();
	await expect(page.getByRole('dialog', {name: 'Add provider'})).toBeVisible();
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
	await name.press('Tab');
	await expect(name).toHaveValue('Ada Lovelace');
	await dialog
		.getByRole('radiogroup', {name: 'role'})
		.getByRole('radio', {name: 'researcher'})
		.click();
	await dialog.getByRole('button', {name: 'Save changes'}).click();
	await expect(dialog.getByText('Saved', {exact: true})).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(row).toBeFocused();
	await expect(row).toHaveAccessibleName(
		'Ada Lovelace, researcher, profile settings',
	);
});

async function addFolder(folder: string) {
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
	}, folder);
	await page
		.getByRole('button', {name: 'Add a project folder', exact: true})
		.click();
}

test('the projects heading adds a folder straight from the folder picker, including one removed from the sidebar', async () => {
	const second = path.join(work, 'second');
	mkdirSync(second);
	writeFileSync(path.join(second, '.fake-nanocoder'), 'start-models');
	await addFolder(second);
	await expect(
		page.getByRole('button', {name: /project threads for second$/}),
	).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(message()).toBeEnabled();
	await expect(
		page.getByRole('heading', {name: 'What should we work on?', exact: true}),
	).toBeVisible();

	await page
		.getByRole('button', {name: 'Actions for project', exact: true})
		.click();
	await page.getByRole('menuitem', {name: 'Remove from sidebar'}).click();
	const removed = page.getByRole('button', {name: 'Expand project chats'});
	await expect(removed).toHaveCount(0);
	await addFolder(path.join(work, 'project'));
	await expect(
		page.getByRole('button', {name: /project threads for project$/}),
	).toBeVisible();
	await expect(
		page.getByRole('button', {name: 'Expand second chats', exact: true}),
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

test('standalone threads stay above Projects, scope switching moves between Standalone and a folder, and restart restores standalone', async () => {
	await message().fill('standalone note');
	await message().press('Enter');
	await expect(
		page.getByRole('heading', {name: 'standalone note', exact: true}),
	).toBeVisible();
	await expect(page.locator('.standalone-section .threads-count')).toHaveText(
		'1',
	);
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(
		page.getByRole('button', {name: 'Toggle workbench', exact: true}),
	).toHaveCount(0);

	await openProjectFolder(page, path.join(work, 'project'));
	await expect(page.locator('.shell-breadcrumb')).toHaveCount(0);
	await expect(
		page.getByRole('button', {name: 'Toggle workbench', exact: true}),
	).toBeVisible();
	await expect(
		page.locator('.standalone-section .thread-open', {
			hasText: 'standalone note',
		}),
	).toBeVisible();
	const scopeSelect = page.getByRole('combobox', {
		name: 'Workspace for this thread',
		exact: true,
	});
	await expect(scopeSelect).toHaveText('project');
	await scopeSelect.click();
	const projectOption = page.locator(
		'.composer-scope-select .dropdown-option:has(.dropdown-option-description)',
	);
	const labelBox = await projectOption
		.locator('.dropdown-option-label')
		.boundingBox();
	const descBox = await projectOption
		.locator('.dropdown-option-description')
		.boundingBox();
	if (!labelBox || !descBox)
		throw new Error('Missing scope option label or path description');
	expect(descBox.y).toBeGreaterThanOrEqual(labelBox.y + labelBox.height);
	await page.getByRole('option', {name: 'Standalone', exact: true}).click();
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(
		page.getByRole('button', {name: 'Toggle workbench', exact: true}),
	).toHaveCount(0);

	const cli = path.join(work, 'nanocoder', 'dist', 'cli.js');
	await app.close();
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(page.getByRole('region', {name: 'get started'})).toHaveCount(0);
	await expect(
		page.locator('.standalone-section .thread-open', {
			hasText: 'standalone note',
		}),
	).toBeVisible();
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

test('archived standalone threads can be viewed and unarchived from the Threads heading', async () => {
	await message().fill('standalone archive check');
	await message().press('Enter');
	await expect(
		page.getByRole('heading', {name: 'standalone archive check', exact: true}),
	).toBeVisible();
	await expect(page.locator('.standalone-section .threads-count')).toHaveText(
		'1',
	);

	await page.getByRole('button', {name: 'thread actions', exact: true}).click();
	await page
		.getByRole('dialog', {name: 'thread actions', exact: true})
		.getByRole('button', {name: 'archive thread…', exact: true})
		.click();
	const confirm = page.getByRole('dialog', {
		name: 'archive thread',
		exact: true,
	});
	await confirm
		.getByRole('button', {name: 'archive thread', exact: true})
		.click();
	await expect(confirm).toHaveCount(0);
	await expect(page.locator('.standalone-section .threads-count')).toHaveCount(
		0,
	);

	// Switching to a folder when only archived standalone threads remain keeps the archive trigger reachable.
	await openProjectFolder(page, path.join(work, 'project'));
	await expect(page.locator('.shell-breadcrumb')).toHaveCount(0);
	await expect(page.locator('.standalone-section .threads-count')).toHaveCount(
		0,
	);
	const archiveTrigger = page.getByRole('button', {
		name: 'Archived standalone threads',
		exact: true,
	});
	await expect(archiveTrigger).toBeVisible();
	await archiveTrigger.click();
	const archivePage = page.getByRole('region', {
		name: 'archived threads',
		exact: true,
	});
	await expect(archivePage).toContainText('standalone archive check');
	await archivePage
		.getByRole('button', {name: 'Unarchive standalone archive check'})
		.click();
	await archivePage.getByRole('button', {name: 'Back to conversation'}).click();
	await expect(archivePage).toHaveCount(0);
	await expect(archiveTrigger).toBeFocused();
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(page.locator('.standalone-section .threads-count')).toHaveText(
		'1',
	);
	await expect(
		page.locator('.standalone-section .thread-open', {
			hasText: 'standalone archive check',
		}),
	).toBeVisible();
});

test('standalone arrival with no provider shows the provider strip and hands focus to the draft after adding one', async () => {
	await app.evaluate(({dialog}) => {
		dialog.showMessageBox = (async options => ({
			response: JSON.stringify(options).includes('count towards usage') ? 1 : 0,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	});
	await expect(page.locator('.shell-breadcrumb')).toHaveText('· standalone');
	await expect(strip()).toBeVisible();
	await expect(
		page.getByRole('button', {name: '+ Add provider', exact: true}),
	).toBeVisible();

	await strip().click();
	const setup = page.getByRole('dialog', {name: 'Add provider'});
	await expect(setup).toBeVisible();
	await setup.getByRole('button', {name: 'Custom Provider'}).click();
	const availability = setup.getByRole('combobox', {
		name: 'Availability',
		exact: true,
	});
	await availability.click();
	await expect(
		setup.getByRole('option', {name: 'All projects', exact: true}),
	).toBeVisible();
	await expect(
		setup.getByRole('option', {name: 'Until Nanocoder stops', exact: true}),
	).toBeVisible();
	await expect(
		setup.getByRole('option', {name: 'This project', exact: true}),
	).toHaveCount(0);
	await page.keyboard.press('Escape');
	await setup.getByRole('button', {name: 'Back', exact: true}).click();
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
		page.getByRole('combobox', {
			name: 'provider for this standalone thread',
			exact: true,
		}),
		'OpenAI',
	);
});

test('standalone arrival with no provider returns focus from the inline + Add provider button to the draft after setup', async () => {
	await app.evaluate(({dialog}) => {
		dialog.showMessageBox = (async options => ({
			response: JSON.stringify(options).includes('count towards usage') ? 1 : 0,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	});
	const addButton = page.getByRole('button', {
		name: '+ Add provider',
		exact: true,
	});
	await expect(addButton).toBeVisible();
	await addButton.click();
	const setup = page.getByRole('dialog', {name: 'Add provider'});
	await expect(setup).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(setup).toHaveCount(0);
	await expect(addButton).toBeFocused();

	await addButton.press('Enter');
	await setup.getByRole('button', {name: 'OpenAI'}).click();
	const key = setup.getByLabel('API key');
	await key.fill('sample-password');
	await key.press('Enter');
	await expect(setup.getByRole('status')).toContainText(
		'ready with first-default',
	);
	await setup.getByRole('button', {name: 'Done'}).click();
	await expect(setup).toHaveCount(0);
	await expect(addButton).toHaveCount(0);
	await expect(message()).toBeFocused();
	await expectValue(
		page.getByRole('combobox', {
			name: 'provider for this standalone thread',
			exact: true,
		}),
		'OpenAI',
	);
});
