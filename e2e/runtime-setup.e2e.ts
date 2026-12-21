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
import {childEnv} from '@/main/nanocoder/launch';
import {electron} from './qa/electron';
import {openProjectFolderButton} from './qa/open-folder';
import {runtimePanel} from './qa/runtime-settings';

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-e2e-')));
const fakeCli = path.join(work, 'nanocoder', 'dist', 'cli.js');
const missing = 'Nanocoder is not installed or not on PATH';
let app: ElectronApplication;
let page: Page;

// No runtime override and an empty PATH, so a development build finds no Nanocoder.
function withoutRuntime(): Record<string, string> {
	const emptyPath = path.join(work, 'empty-path');
	mkdirSync(emptyPath, {recursive: true});
	return {
		...Object.fromEntries(
			Object.entries(childEnv(process.env)).filter(
				(entry): entry is [string, string] =>
					entry[1] !== undefined &&
					!/^(PATH|NANOCODER_DESKTOP_.*)$/i.test(entry[0]),
			),
		),
		PATH: emptyPath,
		NANOCODER_TEST_SCOPED_SESSIONS: '1',
	};
}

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
		env: withoutRuntime(),
	});
	page = await app.firstWindow();
});

test.afterAll(async () => {
	await app.close();
	rmSync(work, {recursive: true, force: true});
});

test('a missing runtime offers its setup step on every project entry point, and checking again restores them', async () => {
	const welcome = page.getByRole('region', {name: 'get started', exact: true});
	const setup = welcome.getByRole('button', {
		name: 'set up Nanocoder',
		exact: true,
	});
	await expect(setup).toBeVisible();
	await expect(welcome).toContainText(missing);
	await expect(
		welcome.getByRole('button', {name: 'open a project folder'}),
	).toHaveCount(0);
	const rail = page.getByRole('complementary', {name: 'project rail'});
	await expect(
		rail.getByRole('button', {name: 'set up Nanocoder', exact: true}),
	).toBeVisible();
	await expect(rail.getByRole('button', {name: 'check again'})).toHaveCount(0);

	await page
		.getByRole('button', {name: 'command palette', exact: true})
		.click();
	await page
		.getByRole('combobox', {name: 'find a thread or action', exact: true})
		.fill('open a project folder');
	const command = page.getByRole('option', {name: /open a project folder/});
	await expect(command).toHaveAttribute('aria-disabled', 'true');
	await expect(command).toContainText('set up Nanocoder first');
	await page.keyboard.press('Escape');

	await rail
		.locator('.project-switch-name', {hasText: 'Choose a project'})
		.click();
	const projects = page.getByRole('dialog', {name: 'your projects'});
	await expect(projects).toContainText(missing);
	await expect(
		projects.getByRole('button', {name: /add project folder/}),
	).toHaveCount(0);
	await projects
		.getByRole('button', {name: 'set up Nanocoder', exact: true})
		.click();
	const panel = runtimePanel(page);
	await expect(panel).toBeVisible();
	await expect(
		panel.getByRole('heading', {name: 'set up Nanocoder', exact: true}),
	).toBeVisible();
	await expect(panel).toContainText('npm install -g @nanocollective/nanocoder');

	await app.evaluate(
		(_, runtime) => {
			process.env.NANOCODER_DESKTOP_CLI = runtime.cli;
			process.env.NANOCODER_DESKTOP_NODE = runtime.node;
		},
		{cli: fakeCli, node: process.execPath},
	);
	await panel.getByRole('button', {name: 'check again', exact: true}).click();
	await expect(panel).toContainText('9.9.9');
	await expect(
		panel.getByRole('heading', {name: 'set up Nanocoder'}),
	).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
	await expect(openProjectFolderButton(page)).toBeEnabled();
	await expect(setup).toHaveCount(0);
	await expect(rail.getByRole('alert')).toHaveCount(0);
});

test('a rejected runtime lookup shows a recoverable error on welcome and recovers via check again', async () => {
	const retryWork = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-e2e-')),
	);
	const retryApp = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(retryWork, 'profile')}`],
		env: withoutRuntime(),
	});
	try {
		const retryPage = await retryApp.firstWindow();
		await expect(
			retryPage
				.getByRole('region', {name: 'get started'})
				.getByRole('button', {name: 'set up Nanocoder', exact: true}),
		).toBeVisible();
		await retryApp.evaluate(
			({ipcMain}, {cli, node, nodeVersion}) => {
				let calls = 0;
				ipcMain.removeHandler('nanocoder:get-runtime');
				ipcMain.handle('nanocoder:get-runtime', async () => {
					calls++;
					if (calls === 1) throw new Error('transient runtime lookup error');
					return {
						ok: true,
						value: {
							cliPath: cli,
							nodePath: node,
							nodeVersion,
							version: '9.9.9',
							source: 'override',
						},
					};
				});
			},
			{cli: fakeCli, node: process.execPath, nodeVersion: process.version},
		);
		await retryPage.reload();

		const welcome = retryPage.getByRole('region', {
			name: 'get started',
			exact: true,
		});
		const review = welcome.getByRole('button', {
			name: 'review runtime',
			exact: true,
		});
		await expect(review).toBeVisible();
		await expect(welcome).toContainText(
			'Nanocoder runtime details could not be checked',
		);
		await review.click();

		const panel = runtimePanel(retryPage);
		await expect(panel).toBeVisible();
		await expect(panel.getByRole('alert')).toContainText(
			'Nanocoder runtime details could not be checked',
		);
		await panel.getByRole('button', {name: 'check again', exact: true}).click();
		await expect(panel).toContainText('9.9.9');
		await expect(panel.getByRole('alert')).toHaveCount(0);
		await retryPage.keyboard.press('Escape');
		await expect(panel).toBeHidden();
		await expect(openProjectFolderButton(retryPage)).toBeEnabled();
	} finally {
		await retryApp.close();
		rmSync(retryWork, {recursive: true, force: true});
	}
});
