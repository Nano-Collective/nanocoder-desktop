import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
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
import type {DesktopApi} from '@/shared/desktop-api';
import type {ProjectEvent} from '@/shared/ipc';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openFolderFromPalette} from './qa/open-folder';
import {openRuntimeSettings, runtimePanel} from './qa/runtime-settings';

let work: string;
let root: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
	work = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-recovery-e2e-')),
	);
	root = path.join(work, 'project');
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
	copyFileSync('source/main/nanocoder/fixtures/fake-nanocoder.mjs', cli);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
	}, root);
	await page.evaluate(() => {
		const state = window as unknown as {
			desktop: DesktopApi;
			recoveryEvents: ProjectEvent[];
		};
		state.recoveryEvents = [];
		state.desktop.onProjectEvent(event => state.recoveryEvents.push(event));
	});
});
test.afterEach(async () => {
	await app?.close();
	rmSync(work, {recursive: true, force: true});
});

async function open(mode = 'ok'): Promise<string> {
	writeFileSync(path.join(root, '.fake-nanocoder'), mode);
	await openFolderFromPalette(page, root);
	await expect(
		page.getByRole('textbox', {name: 'message', exact: true}),
	).toBeEnabled();
	return page.evaluate(folder => {
		const events = (window as unknown as {recoveryEvents: ProjectEvent[]})
			.recoveryEvents;
		const event = [...events]
			.reverse()
			.find(
				event =>
					event.type === 'supervisor' &&
					event.state.status === 'ready' &&
					event.state.agent?.root === folder,
			);
		if (!event) throw new Error('Missing ready state');
		return event.projectId;
	}, root);
}

test('a crashed turn disables the composer and keyboard retry resumes without resending it', async () => {
	const projectId = await open('die-in-turn');
	await page
		.getByRole('textbox', {name: 'message', exact: true})
		.fill('synthetic failed request');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	const recovery = page
		.getByRole('main', {name: 'conversation workspace'})
		.getByRole('region', {name: 'Nanocoder recovery', exact: true});
	await expect(recovery).toContainText('exit code 3');
	await expect(
		page.getByRole('textbox', {name: 'message', exact: true}),
	).toBeDisabled();
	await page.evaluate(async id => {
		await (window as unknown as {desktop: DesktopApi}).desktop.stopProject({
			projectId: id,
		});
	}, projectId);
	writeFileSync(path.join(root, '.fake-nanocoder'), 'ok');
	const retry = recovery.getByRole('button', {
		name: 'retry Nanocoder',
		exact: true,
	});
	await retry.focus();
	await expect(retry).toBeFocused();
	await retry.press('Enter');
	const composer = page.getByRole('textbox', {name: 'message', exact: true});
	await expect(composer).toBeEnabled();
	await expect(composer).toBeFocused();
	await expect(page.getByRole('list', {name: 'conversation'})).toContainText(
		'Earlier answer',
	);
	await expect(
		page
			.locator('.gate-message-user .stream-plain')
			.getByText('synthetic failed request', {exact: true}),
	).toHaveCount(0);
	await expect(page.locator('.ui-badge--failed')).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.locator('.gate-message-failure')).toContainText(
		'Nanocoder stopped during the turn',
	);
	const snapshot = await page.evaluate(async id => {
		const result = await (
			window as unknown as {desktop: DesktopApi}
		).desktop.getDiagnostics({projectId: id});
		if (!result.ok) throw new Error(result.error.code);
		return result.value;
	}, projectId);
	expect(
		snapshot.lines.filter(line => line === '{"method":"session/prompt"}'),
	).toHaveLength(1);
});

test('diagnostics export reviews the exact snapshot and cancellation never writes', async () => {
	await open();
	const target = path.join(work, 'reviewed.txt');
	await app.evaluate(({dialog}, target) => {
		const state = globalThis as {reviewed?: string[]; exports?: number};
		state.reviewed = [];
		state.exports = 0;
		dialog.showMessageBox = (async (...args: unknown[]) => {
			const options = args.at(-1) as {detail?: string};
			state.reviewed?.push(options.detail ?? '');
			return {
				response: state.reviewed?.length === 1 ? 1 : 0,
				checkboxChecked: false,
			};
		}) as typeof dialog.showMessageBox;
		dialog.showSaveDialog = (async () => {
			state.exports = (state.exports ?? 0) + 1;
			return {canceled: false, filePath: target};
		}) as typeof dialog.showSaveDialog;
	}, target);
	await openRuntimeSettings(page);
	await runtimePanel(page)
		.getByRole('button', {name: 'review diagnostics', exact: true})
		.click();
	const diagnostics = page.getByRole('dialog', {
		name: 'review captured diagnostics',
	});
	await expect(diagnostics).toBeVisible();
	await expect(
		diagnostics.getByRole('region', {name: 'redacted diagnostics'}),
	).toBeVisible();
	const captured = await diagnostics.locator('pre').innerText();
	await diagnostics
		.getByRole('button', {name: 'choose export destination…', exact: true})
		.click();
	await expect(diagnostics).toContainText('export cancelled');
	expect(
		await app.evaluate(() => (globalThis as {exports?: number}).exports),
	).toBe(0);
	await diagnostics
		.getByRole('button', {name: 'choose export destination…', exact: true})
		.click();
	await expect(diagnostics).toContainText('diagnostics exported');
	expect(readFileSync(target, 'utf8')).toBe(captured);
	expect(
		await app.evaluate(() => (globalThis as {reviewed?: string[]}).reviewed),
	).toEqual([captured, captured]);
});

test('built main refuses unknown recovery handles and renderer-supplied paths or diagnostics lines', async () => {
	const projectId = await open();
	const results = await page.evaluate(async projectId => {
		const desktop = (window as unknown as {desktop: DesktopApi}).desktop;
		return [
			await desktop.restartProject({
				projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
			}),
			await desktop.restartProject({
				projectId,
				canonicalRoot: '/renderer-path',
			} as {projectId: string}),
			await desktop.exportDiagnostics({
				projectId,
				snapshotId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
				path: '/renderer-path',
				lines: ['unreviewed'],
			} as {projectId: string; snapshotId: string}),
		];
	}, projectId);
	expect(
		results.map(result =>
			result.ok ? 'unexpected-success' : result.error.code,
		),
	).toEqual(['NOT_FOUND', 'VALIDATION', 'VALIDATION']);
});
