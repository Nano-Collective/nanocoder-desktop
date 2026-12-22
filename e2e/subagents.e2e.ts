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
import {openProjectFolder} from './qa/open-folder';
import {turnCancelled, turnEnded} from './qa/turn-state';

const root = path.resolve(import.meta.dirname, '..');
const work = realpathSync.native(
	mkdtempSync(path.join(tmpdir(), 'nd-subagents-')),
);
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
	const cli = path.join(work, 'nanocoder/dist/cli.js');
	mkdirSync(path.dirname(cli), {recursive: true});
	copyFileSync(
		path.join(root, 'source/main/nanocoder/fixtures/fake-nanocoder.mjs'),
		cli,
	);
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
		cwd: root,
		args: [root, `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
	expect(page.url()).toMatch(/^app:\/\/renderer\//);
});

const cards = () => page.locator('.subagent-run-card');
const input = () => page.getByRole('textbox', {name: 'message', exact: true});
const stop = () =>
	page.getByRole('button', {
		name: /stop whole turn:.*entire turn and all subagents/,
	});
async function prompt(text: string) {
	await input().fill(text);
	await input().press('Enter');
}
test.beforeAll(async () => {
	const project = path.join(work, 'project');
	mkdirSync(project);
	writeFileSync(path.join(project, '.fake-nanocoder'), 'subagents');
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
	}, project);
	await openProjectFolder(page, project);
});

test('flat cards retain task and reported progress with one attributed approval queue (SUB-01/02/03)', async () => {
	await prompt('fixture approval');
	await expect(cards()).toHaveCount(1);
	await expect(cards().last()).toContainText('inspect fixture');
	await expect(cards().last()).toContainText('1.2k tokens');
	await expect(cards().last()).toContainText('3 tools (read_file)');
	await expect(cards().last()).toContainText(
		'depth, elapsed time and child tool details were not reported.',
	);
	await expect(page.getByRole('alertdialog')).toHaveCount(1);
	await expect(page.getByRole('alertdialog')).toContainText(
		'execute_bash fixture (explore)',
	);
	await expect(page.getByRole('alertdialog')).toContainText(
		'may still fail afterwards',
	);
	await expect(page.getByRole('alertdialog')).toBeFocused();
	await expect(cards().last()).not.toContainText('private fixture task');
	await stop().click();
	await expect(page.getByText('turn interrupted', {exact: true})).toBeVisible();
	await expect(turnCancelled(page)).toHaveCount(1);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await expect(cards().last()).toContainText('interrupted');
});

test('approved inner tool is not shown as successful when the delegation fails (SUB-03)', async () => {
	await prompt('fixture failure');
	await expect(cards().first()).toContainText('interrupted');
	await expect(page.getByRole('alertdialog')).toHaveCount(1);
	await page
		.getByRole('alertdialog')
		.getByRole('radio', {name: 'Allow'})
		.press('1');
	await expect(turnEnded(page)).toBeVisible();
	await expect(cards().last()).toContainText('failed');
	await expect(
		page
			.locator('.gate-message-tool')
			.filter({hasText: 'execute_bash fixture (explore)'})
			.last(),
	).toContainText('approved · execution result not reported');
	await expect(stop()).toHaveCount(0);
});

test('stop without approval preserves the editable running draft (SUB-04)', async () => {
	await prompt('fixture no approval');
	await expect(stop()).toHaveCount(1);
	const queue = page.getByRole('button', {
		name: 'queue follow-up',
		exact: true,
	});
	await expect(queue).toBeDisabled();
	await page.getByRole('button', {name: 'Toggle workbench'}).click();
	await page.locator('.launch-actions').getByText('Subagents').click();
	const agentPanel = page.locator('#workbench-panel-subagents');
	await expect(agentPanel.locator('.subagent-run-card').last()).toContainText(
		'running',
	);
	await expect(
		agentPanel.getByRole('button', {name: /stop whole turn/}),
	).toHaveCount(0);
	await page.getByRole('button', {name: 'Toggle workbench'}).click();
	await input().fill('unsent fixture draft');
	await expect(queue).toBeEnabled();
	const send = page.getByRole('button', {name: 'send', exact: true});
	await expect(send).toHaveCount(0);
	await stop().focus();
	await stop().press('Enter');
	await expect(page.getByText('turn interrupted', {exact: true})).toBeVisible();
	await expect(turnCancelled(page)).toHaveCount(1);
	await expect(input()).toHaveValue('unsent fixture draft');
	await expect(input()).toBeFocused();
	await expect(send).toBeEnabled();
	await expect(
		page.getByRole('region', {name: 'queued follow-up'}),
	).toHaveCount(0);
	await expect(cards().last()).toContainText('interrupted');
});

test.afterAll(async () => {
	await app?.close();
	rmSync(work, {recursive: true, force: true});
});
