import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
	type ElectronApplication,
	expect,
	type Locator,
	type Page,
	test,
} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {
	type IpcResult,
	type WorkspaceMethod,
	type WorkspaceRequests,
	type WorkspaceValues,
} from '@/shared/ipc';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {activeThreadId} from './qa/rail-draft';
import {expectRuntimeProcess, openRuntimeSettings} from './qa/runtime-settings';

let work: string;
let app: ElectronApplication;
let page: Page;

async function launch() {
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: path.join(work, 'nanocoder/dist/cli.js'),
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
}

test.beforeEach(async () => {
	work = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-project-e2e-')),
	);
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
	await launch();
});

test.afterEach(async () => {
	await app.close();
	rmSync(work, {recursive: true, force: true});
});

function call<K extends WorkspaceMethod>(
	method: K,
	request: WorkspaceRequests[K],
): Promise<IpcResult<WorkspaceValues[K]>> {
	return page.evaluate(
		({method, request}) => {
			const api = (window as unknown as {desktop: DesktopApi}).desktop;
			return (api[method] as (request: unknown) => Promise<unknown>)(request);
		},
		{method, request},
	) as Promise<IpcResult<WorkspaceValues[K]>>;
}

async function picker(folder?: string, response = 1) {
	await app.evaluate(
		({dialog}, {folder, response}) => {
			const state = globalThis as {
				projectPrompts?: unknown[];
				projectPickerCalls?: number;
			};
			state.projectPrompts = [];
			state.projectPickerCalls = 0;
			dialog.showOpenDialog = (async () => {
				state.projectPickerCalls = (state.projectPickerCalls ?? 0) + 1;
				return {canceled: !folder, filePaths: folder ? [folder] : []};
			}) as typeof dialog.showOpenDialog;
			dialog.showMessageBox = (async (...args: unknown[]) => {
				(globalThis as {projectPrompts?: unknown[]}).projectPrompts?.push(
					args.at(-1),
				);
				return {response, checkboxChecked: false};
			}) as typeof dialog.showMessageBox;
		},
		{folder, response},
	);
}

async function add(root: string) {
	await picker(root);
	const result = await call('addProject', {});
	expect(result).toMatchObject({ok: true, value: {status: 'selected'}});
	if (!result.ok || result.value.status !== 'selected')
		throw new Error('Expected a selected project');
	return result.value.project;
}

test('CHAT-02 SEC-17 only a deliberate answer in the isolated folder review can trust the current settings', async () => {
	const root = path.join(work, 'project & tools');
	mkdirSync(root);
	writeFileSync(path.join(root, '.fake-nanocoder'), 'changed');
	const {id: projectId} = await add(root);
	await app.evaluate(({app, BrowserWindow}) => {
		const [parent] = BrowserWindow.getAllWindows();
		if (parent.isVisible()) return;
		parent.isVisible = () => true;
		app.on('browser-window-created', (_event, child) => {
			child.show = () => {};
			child.isFocused = () => true;
			child.isVisible = () => true;
		});
	});
	const review = async () => {
		const next = app.waitForEvent('window', {timeout: 5000});
		const opened = call('openProject', {projectId});
		const prompt = await next;
		const cancel = prompt.getByRole('button', {name: 'Cancel', exact: true});
		await expect(cancel).toBeFocused();
		return {
			async answer(activate: () => Promise<void>) {
				expect(prompt.isClosed()).toBe(false);
				const closed = prompt.waitForEvent('close', {timeout: 5000});
				await activate().catch(error => {
					if (
						!/Target page, context or browser has been closed/.test(
							error.message,
						)
					)
						throw error;
				});
				await closed;
				return opened;
			},
			prompt,
			accept: prompt.getByRole('button', {name: 'Trust and open'}),
		};
	};
	const first = await review();
	await expect(first.prompt.getByRole('heading')).toHaveText(
		'Project settings changed',
	);
	await expect(first.prompt.getByText(root, {exact: true})).toBeVisible();
	await expect(
		first.prompt.getByText('It will run 1 MCP server (fake-server).'),
	).toBeVisible();
	expect(
		await first.prompt.evaluate(
			() => 'desktop' in window || 'require' in window,
		),
	).toBe(false);
	await first.accept.evaluate(button => (button as HTMLButtonElement).click());
	expect(
		await first.answer(() => first.prompt.keyboard.press('Enter')),
	).toMatchObject({value: {status: 'untrusted'}});
	expect(existsSync(path.join(root, '.fake-trusted'))).toBe(false);

	const dismissed = await review();
	const disclosure = dismissed.prompt.locator('summary');
	await expect(disclosure).toHaveAccessibleName(/View details/);
	await disclosure.click();
	await expect(disclosure).toHaveAccessibleName(/Hide details/);
	expect(
		await dismissed.answer(() => dismissed.prompt.keyboard.press('Escape')),
	).toMatchObject({value: {status: 'untrusted'}});

	const replaced = await review();
	const reload = () =>
		app.evaluate(({BrowserWindow}) => {
			BrowserWindow.getAllWindows()
				.find(window => window.getParentWindow())
				?.reload();
		});
	expect(await replaced.answer(reload)).toMatchObject({
		value: {status: 'untrusted'},
	});
	expect(existsSync(path.join(root, '.fake-trusted'))).toBe(false);

	const stale = await review();
	writeFileSync(path.join(root, '.fake-fingerprint'), 'fingerprint-2');
	expect(await stale.answer(() => stale.accept.click())).toMatchObject({
		value: {status: 'untrusted'},
	});
	expect(existsSync(path.join(root, '.fake-trusted'))).toBe(false);

	const current = await review();
	await current.accept.focus();
	expect(
		await current.answer(() => current.prompt.keyboard.press('Space')),
	).toMatchObject({value: {status: 'opened'}});
	expect(readFileSync(path.join(root, '.fake-trust-calls'), 'utf8')).toBe(
		'--status --json\n'.repeat(4) +
			'--grant fingerprint-1\n--status --json\n--grant fingerprint-2\n',
	);
});

test('a canonical non-Git project selected in main remains in recents after restart (CHAT-01)', async () => {
	const root = path.join(work, 'project');
	mkdirSync(root);
	const link = path.join(work, 'alias');
	symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
	const project = await add(link);
	expect(project).toMatchObject({
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'project',
		trusted: false,
		defaultMode: 'normal',
	});
	await app.close();
	await launch();
	expect(await call('listProjects', {})).toMatchObject({
		ok: true,
		value: [project],
	});
});

test("workspace opening shows Nanocoder's own summary and saves exactly what was shown (DEC-30)", async () => {
	const root = path.join(work, 'project');
	mkdirSync(path.join(root, '.nanocoder/plugins'), {recursive: true});
	writeFileSync(path.join(root, '.fake-nanocoder'), 'untrusted');
	writeFileSync(
		path.join(root, '.nanocoder/plugins/example.mjs'),
		'throw new Error("must not execute in desktop");',
	);
	const project = await add(root);
	await picker(root, 0);
	expect(await call('openProject', {projectId: project.id})).toMatchObject({
		ok: true,
		value: {
			status: 'opened',
			project: {trusted: true},
			supervisor: {status: 'ready', activeThreadId: null},
		},
	});
	const prompts = await app.evaluate(
		() =>
			(
				globalThis as {
					projectPrompts?: Array<{detail?: string; defaultId?: number}>;
				}
			).projectPrompts ?? [],
	);
	expect(prompts).toHaveLength(1);
	expect(prompts[0].detail).toContain(root);
	expect(prompts[0].detail).toContain(
		'It will run 1 MCP server (fake-server).',
	);
	expect(prompts[0].defaultId).toBe(1);
	expect(existsSync(path.join(root, '.fake-trusted'))).toBe(true);
	expect(readFileSync(path.join(root, '.fake-trust-calls'), 'utf8')).toBe(
		'--status --json\n--grant fingerprint-1\n',
	);
});

test('native refusal leaves the project untrusted and renderer start remains denied (SEC-17)', async () => {
	const root = path.join(work, 'project');
	mkdirSync(root);
	writeFileSync(path.join(root, '.fake-nanocoder'), 'untrusted');
	const project = await add(root);
	expect(await call('openProject', {projectId: project.id})).toMatchObject({
		ok: true,
		value: {status: 'untrusted'},
	});
	expect(await call('listProjects', {})).toMatchObject({
		ok: true,
		value: [{trusted: false}],
	});
	expect(await call('startProject', {projectId: project.id})).toMatchObject({
		ok: false,
		error: {code: 'DENIED'},
	});
	expect(existsSync(path.join(root, '.fake-trusted'))).toBe(false);
});

test('locating a moved project preserves its id and requires fresh trust (CHAT-01)', async () => {
	const root = path.join(work, 'project');
	mkdirSync(root);
	const project = await add(root);
	const moved = path.join(work, 'moved');
	await app.close();
	renameSync(root, moved);
	await launch();
	expect(
		await page.evaluate(() =>
			(
				window as unknown as {desktop: DesktopApi}
			).desktop.getNanocoderRuntime(),
		),
	).toMatchObject({ok: true, value: {version: '9.9.9'}});
	expect(await call('listProjects', {})).toMatchObject({
		ok: true,
		value: [{availability: 'missing'}],
	});
	await picker(moved);
	expect(await call('locateProject', {projectId: project.id})).toMatchObject({
		ok: true,
		value: {
			status: 'selected',
			project: {
				id: project.id,
				canonicalRoot: moved,
				sessionCwd: moved,
				trusted: false,
			},
		},
	});
});

function projectsDialog() {
	return page.getByRole('dialog', {name: 'your projects'});
}

function projectsRecent() {
	return projectsDialog().getByRole('region', {name: 'recent projects'});
}

async function showProjects() {
	const dialog = projectsDialog();
	if (!(await dialog.isVisible())) {
		await page.getByRole('button', {name: 'Project options'}).click();
		await page
			.getByRole('button', {name: 'Manage projects', exact: true})
			.click();
	}
	await expect(dialog).toBeVisible();
	await expect(
		dialog.getByText('waiting for the project request or native dialog'),
	).toHaveCount(0);
}

async function closeDialog(dialog: Locator) {
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
}

test('a project icon saves by folder, survives reload and is shared by the compact picker', async () => {
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const tide = path.join(work, 'Tide');
	const mesa = path.join(work, 'Mesa');
	for (const folder of [tide, mesa]) {
		mkdirSync(folder);
		await add(folder);
	}
	await picker(tide);
	await button('Add a project folder').click();
	const opener = button('Collapse project threads for Tide');
	await expect(opener).toBeVisible();
	const other = button('Collapse Mesa chats').locator('.project-icon');
	const original = await other.getAttribute('data-glyph');
	if (!original) throw new Error('Expected a default project icon for Mesa');
	const settings = page.getByRole('dialog', {name: 'settings', exact: true});
	await opener.click({button: 'right'});
	await page.getByRole('menuitem', {name: 'Project settings'}).click();
	await expect(settings.getByRole('tab', {name: 'projects'})).toHaveAttribute(
		'aria-selected',
		'true',
	);
	await expect(settings.getByRole('heading', {name: 'Tide'})).toBeVisible();
	await settings.getByRole('textbox', {name: 'Search icons'}).fill('wav');
	await button('Waves').click();
	await button('Purple').click();
	await button('Save icon').click();
	await expect(
		button('Choose icon for Tide').locator('.project-icon'),
	).toHaveAttribute('data-glyph', 'Waves');
	await button('Choose icon for Tide').click();
	await button('Pixel sprite').click();
	await expect(settings.locator('.project-icon-heading img')).toHaveAttribute(
		'src',
		/^data:image\/svg\+xml,/,
	);
	await button('Cancel').click();
	await button('Choose icon for Tide').click();
	await button('First two letters').click();
	await button('Save icon').click();
	await expect(
		button('Choose icon for Tide').locator('.project-icon'),
	).toHaveText('TI');
	await button('Undo').click();
	await closeDialog(settings);
	await expect(opener.locator('.project-icon')).toHaveAttribute(
		'data-glyph',
		'Waves',
	);
	await expect(opener.locator('.project-icon')).toHaveAttribute(
		'data-icon-colour',
		'Purple',
	);
	await expect(other).toHaveAttribute('data-glyph', original);
	await page.reload();
	await expect(opener.locator('.project-icon')).toHaveAttribute(
		'data-glyph',
		'Waves',
	);
	await button('collapse sidebar').click();
	await expect(button('Tide threads').locator('.project-icon')).toHaveAttribute(
		'data-glyph',
		'Waves',
	);
	await button('Tide threads').click();
	await button('Project settings for Tide').click();
	await expect(settings.getByRole('heading', {name: 'Tide'})).toBeVisible();
	await button('Reset to default').click();
	await button('Save icon').click();
	await settings.getByRole('tab', {name: 'appearance'}).click();
	await settings.getByRole('radio', {name: 'One picker'}).click();
	await closeDialog(settings);
	await button('Projects').click();
	await button('Mesa').click();
	await expect(button('New thread in Mesa')).toBeVisible();
	await button('Show full sidebar').click();
	await expect(opener).toBeVisible();
	await expect(other).toHaveAttribute('data-glyph', original);
});

test('a direct supervisor trust refusal revokes the previously recorded desktop trust (SEC-17)', async () => {
	const root = path.join(work, 'project');
	mkdirSync(root);
	writeFileSync(path.join(root, '.fake-nanocoder'), 'untrusted');
	const project = await add(root);
	await picker(root, 0);
	expect(await call('openProject', {projectId: project.id})).toMatchObject({
		ok: true,
		value: {status: 'opened'},
	});
	await call('stopProject', {projectId: project.id});
	rmSync(path.join(root, '.fake-trusted'));
	await picker(root, 1);
	expect(await call('startProject', {projectId: project.id})).toMatchObject({
		ok: true,
		value: {status: 'untrusted'},
	});
	expect(await call('listProjects', {})).toMatchObject({
		ok: true,
		value: [{trusted: false}],
	});
});

test('opening a recent project exposes only its own thread and restores each project draft on return (CHAT-02, CHAT-03)', async () => {
	const first = path.join(work, 'first-project');
	const second = path.join(work, 'second-project');
	mkdirSync(first);
	mkdirSync(second);
	await add(first);
	await add(second);
	await picker(first);
	await page
		.getByRole('button', {name: 'Add a project folder', exact: true})
		.click();
	await expect(page.locator('.project-switch')).toHaveText('first-project');
	await expect(page.getByRole('textbox', {name: 'message'})).toBeVisible();
	const input = page.getByRole('textbox', {name: 'message'});
	await input.fill('first project private draft');
	const folders = page.locator('.project-navigation-row .project-switch-name');
	const originalOrder = await folders.allTextContents();
	const selected = page.locator('.thread-row[data-selected="true"]');
	await expect(selected).toHaveCount(0);
	const firstThreadId = await activeThreadId(page);
	expect(firstThreadId).not.toBeNull();
	if (!firstThreadId) throw new Error('Expected the first selected thread');
	await showProjects();
	const recent = projectsRecent();
	await showProjects();
	await recent
		.getByRole('button', {name: 'open second-project', exact: true})
		.click();
	await expect(page.getByLabel('project trust feedback')).toContainText(
		'project ready: second-project',
	);
	await expect(input).toBeEnabled();
	await expect(input).toHaveValue('');
	await expect.poll(() => activeThreadId(page)).not.toBe(firstThreadId);
	const secondRuntime = await openRuntimeSettings(page);
	await expect(secondRuntime.locator('.runtime-rows')).toContainText(second);
	await closeDialog(secondRuntime);
	await input.fill('second project private draft');
	await expect(folders).toHaveText(originalOrder, {timeout: 1500});
	await page
		.getByRole('button', {name: 'Collapse first-project chats'})
		.click();
	await page.getByRole('button', {name: 'Expand first-project chats'}).click();
	await expect(page.locator('.project-preview button')).toHaveCount(0);
	await page.getByRole('button', {name: 'Actions for first-project'}).click();
	await page.getByRole('menuitem', {name: 'Open project'}).click();
	await expect(input).toHaveValue('first project private draft');
	await expect.poll(() => activeThreadId(page)).toBe(firstThreadId);
	const firstRuntime = await openRuntimeSettings(page);
	await expect(firstRuntime.locator('.runtime-rows')).toContainText(first);
	await closeDialog(firstRuntime);
	await showProjects();
	await recent
		.getByRole('button', {name: 'open second-project', exact: true})
		.click();
	await expect(input).toHaveValue('second project private draft');
	await expect(selected).toHaveCount(0);
	await expectRuntimeProcess(page, '✓ ACP connected');
	await showProjects();
	await expect(recent.locator('[aria-current="true"]')).toContainText(
		'second-project',
	);
	await expect(
		page.locator('.shell-composer').getByLabel('project trust feedback'),
	).toBeVisible();
	await page.emulateMedia({reducedMotion: 'reduce'});
	for (const [theme, color] of [
		['dark', 'rgb(230, 230, 230)'],
		['light', 'rgb(10, 10, 10)'],
	]) {
		await page.evaluate(theme => {
			document.documentElement.dataset.theme = theme;
		}, theme);
		await expect(
			recent.locator('[aria-current="true"] .projects-dialog-name').first(),
		).toHaveCSS('color', color);
	}
});
