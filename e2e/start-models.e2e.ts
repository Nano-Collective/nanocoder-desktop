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
import {choose, expectValue} from './qa/dropdown';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolder} from './qa/open-folder';

let work: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async ({}, testInfo) => {
	work = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-start-models-')),
	);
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
		testInfo.title.includes('graphical provider') ? 'wizard' : 'start-models',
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
	await openProjectFolder(page, root);
});

test.afterEach(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

test('CHAT-10 graphical provider setup discovers models and selects the requested first model', async () => {
	await app.evaluate(({dialog}) => {
		dialog.showMessageBox = (async () => ({
			response: 1,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	});
	const provider = page.getByRole('combobox', {name: /^provider for/});
	await provider.click();
	await page.getByRole('option', {name: '+ Add provider'}).click();
	const setup = page.getByRole('dialog', {name: 'Add provider'});
	const button = (name: string) =>
		setup.getByRole('button', {name, exact: true});
	await button('Custom Provider').click();
	await setup.getByLabel('Provider name').fill('Local models');
	await setup.getByLabel('Base URL').fill('http://remote.invalid/v1');
	await button('Continue').click();
	await expect(setup.getByRole('alert')).toContainText('HTTPS');
	await setup.getByLabel('Base URL').fill('http://localhost:8080/v1');
	await choose(setup.getByRole('combobox', {name: 'Availability'}), 'project');
	await expect(setup.getByText(/confirm folder trust again/)).toBeVisible();
	await button('Continue').click();
	await button('Find models').click();
	await setup.getByLabel('one', {exact: true}).check();
	await setup.getByLabel('two', {exact: true}).check();
	await button('Review').click();
	await choose(setup.getByRole('combobox', {name: 'First model'}), 'two');
	await expect(setup.getByText('This project', {exact: true})).toBeVisible();
	await button('Add provider').click();
	await expect(setup.getByRole('status')).toContainText('ready with two');
	await button('Done').click();
	await expectValue(provider, 'Local models');
	const model = page.getByRole('combobox', {name: /^model for/});
	await expectValue(model, 'two');
	await model.click();
	await expect(
		page.getByRole('option', {name: 'one', exact: true}),
	).toBeVisible();
	await model.press('Escape');
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('use selected provider');
	await input.press('Enter');
	await expect(
		page.getByRole('heading', {name: 'use selected provider'}),
	).toBeVisible();
	await expectValue(model, 'two');
});

test('CHAT-10 graphical provider setup allows manual entry after empty discovery, handles cancellation and clears keys', async () => {
	await app.evaluate(({dialog}) => {
		dialog.showMessageBox = (async options => ({
			response:
				'buttons' in options && options.buttons?.[1] === 'Find models' ? 1 : 0,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	});
	const provider = page.getByRole('combobox', {name: /^provider for/});
	await provider.click();
	await page.getByRole('option', {name: '+ Add provider'}).click();
	const setup = page.getByRole('dialog', {name: 'Add provider'});
	const button = (name: string) =>
		setup.getByRole('button', {name, exact: true});
	await button('Custom Provider').click();
	await setup.getByLabel('Provider name').fill('Temporary');
	await setup.getByLabel('Base URL').fill('http://localhost:1234/empty');
	await setup.getByLabel('API key').fill('synthetic-test-key');
	await expect(setup.getByLabel('Availability')).toHaveCount(0);
	await button('Continue').click();
	await button('Find models').click();
	await expect(setup.getByRole('status')).toContainText('No models returned');
	const ids = setup.getByRole('textbox', {name: 'Model IDs'});
	await ids.fill('temporary');
	await ids.press('Enter');
	await button('Remove temporary').click();
	await expect(button('Remove temporary')).toHaveCount(0);
	await ids.fill('manual');
	await ids.press(',');
	await ids.press('Backspace');
	await expect(button('Remove manual')).toHaveCount(0);
	await ids.evaluate(el => {
		const clipboardData = new DataTransfer();
		clipboardData.setData('text', 'manual, manual\nsecond');
		el.dispatchEvent(
			new ClipboardEvent('paste', {
				clipboardData,
				bubbles: true,
				cancelable: true,
			}),
		);
	});
	await expect(button('Remove second')).toHaveCount(1);
	await expect(button('Remove manual')).toHaveCount(1);
	await button('Review').click();
	await expect(setup.getByText('manual, second')).toBeVisible();
	await expect(setup.getByText('Until Nanocoder stops')).toBeVisible();
	await expect(setup).not.toContainText('synthetic-test-key');
	await button('Add provider').click();
	await button('Back').click();
	await button('Back').click();
	await button('Back').click();
	await button('Custom Provider').click();
	await expect(setup.getByLabel('API key')).toHaveValue('');
	await button('Cancel').click();
	await expectValue(provider, 'a');
});
