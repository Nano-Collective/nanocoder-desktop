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
import {crc32, deflateSync} from 'node:zlib';
import {
	type ElectronApplication,
	expect,
	type Page,
	test,
} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';

const NAME = 'Ada Lovelace';

let work: string;
let app: ElectronApplication;
let page: Page;
let output = '';
const desktop = (target: Page) =>
	target.evaluate(() =>
		(window as unknown as {desktop: DesktopApi}).desktop.profile.get(),
	);

// A real, decodable PNG: four coloured quarters, so the centre crop is visible.
function quarteredPng(width: number, height: number): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const length = Buffer.alloc(4);
		length.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(body));
		return Buffer.concat([length, body, crc]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 2;
	const colours = [
		[0x4f, 0x7c, 0xe8],
		[0xe8, 0x9a, 0x4f],
		[0x5f, 0xc8, 0x8f],
		[0xd8, 0x5f, 0x8a],
	];
	const rows = Array.from({length: height}, (_, y) => {
		const row = Buffer.alloc(1 + width * 3);
		for (let x = 0; x < width; x++)
			row.set(
				colours[(y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1)],
				1 + x * 3,
			);
		return row;
	});
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(Buffer.concat(rows))),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

function file(name: string, bytes: Buffer | string): string {
	const target = path.join(work, 'images', name);
	writeFileSync(target, bytes);
	return target;
}

async function pick(chosen: string | null) {
	await app.evaluate(({dialog}, picked) => {
		dialog.showOpenDialog = (async () =>
			picked
				? {canceled: false, filePaths: [picked]}
				: {canceled: true, filePaths: []}) as typeof dialog.showOpenDialog;
	}, chosen);
}

async function launch() {
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: path.join(work, 'nanocoder/dist/cli.js'),
			nodePath: process.execPath,
		}),
	});
	const child = app.process();
	child.stdout?.on('data', chunk => {
		output += String(chunk);
	});
	child.stderr?.on('data', chunk => {
		output += String(chunk);
	});
	page = await app.firstWindow();
}

async function openProfile() {
	if (await page.evaluate(() => innerWidth < 768))
		await page.getByRole('button', {name: 'show sidebar'}).click();
	await page.getByRole('button', {name: 'settings', exact: true}).click();
	const dialog = page.getByRole('dialog', {name: 'settings', exact: true});
	await expect(dialog).toBeVisible();
	await dialog.getByRole('tab', {name: 'profile', exact: true}).click();
	await expect(
		dialog.getByRole('heading', {name: 'profile', exact: true}),
	).toBeVisible();
	return dialog;
}

test.beforeAll(async () => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-profile-')));
	mkdirSync(path.join(work, 'project'));
	mkdirSync(path.join(work, 'images'));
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
	await pick(path.join(work, 'project'));
	const added = await page.evaluate(() =>
		(window as unknown as {desktop: DesktopApi}).desktop.addProject({}),
	);
	if (!added.ok || added.value.status !== 'selected')
		throw new Error('Project was not added');
	const projectId = added.value.project.id;
	const opened = await page.evaluate(
		id =>
			(window as unknown as {desktop: DesktopApi}).desktop.openProject({
				projectId: id,
			}),
		projectId,
	);
	expect(opened).toMatchObject({ok: true, value: {status: 'opened'}});
});

test.afterEach(async () => {
	if (page.isClosed()) return;
	const dialog = page.getByRole('dialog', {name: 'settings', exact: true});
	if ((await dialog.count()) === 0) return;
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
});

test.afterAll(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

test('name and role are checked, saved and editable with the keyboard', async () => {
	const dialog = await openProfile();
	const name = dialog.getByRole('textbox', {name: 'name', exact: true});
	await name.fill('   ');
	await name.press('Enter');
	await expect(dialog.getByRole('alert')).toHaveText('enter a name.');
	await expect(name).toHaveAttribute('aria-invalid', 'true');
	await name.fill(`  ${NAME}  `);
	await expect(
		dialog.getByText('Unsaved changes').filter({visible: true}),
	).toBeVisible();
	await dialog.getByRole('button', {name: 'Save changes'}).press('Enter');
	await expect
		.poll(async () => (await desktop(page)).ok && (await desktop(page)))
		.toMatchObject({value: {name: NAME}});
	await expect(name).toHaveValue(NAME);
	await expect(dialog.getByRole('alert')).toHaveCount(0);

	const roles = dialog.getByRole('radiogroup', {name: 'role'});
	await expect(roles.getByRole('radio')).toHaveText([
		'engineer',
		'designer',
		'researcher',
		'other',
	]);
	await roles.getByRole('radio', {name: 'researcher'}).click();
	await expect(roles.getByRole('radio', {name: 'researcher'})).toHaveAttribute(
		'aria-checked',
		'true',
	);
	await page.keyboard.press('ArrowRight');
	const other = roles.getByRole('radio', {name: 'other'});
	await expect(other).toBeFocused();
	await expect(other).toHaveAttribute('aria-checked', 'true');
	await dialog.getByRole('button', {name: 'clear role'}).focus();
	await page.keyboard.press('Enter');
	await expect(roles.getByRole('radio', {checked: true})).toHaveCount(0);
	const engineer = roles.getByRole('radio', {name: 'engineer'});
	await expect(engineer).toBeFocused();
	await page.keyboard.press('Space');
	await expect(engineer).toHaveAttribute('aria-checked', 'true');
	await dialog.getByRole('button', {name: 'Save changes'}).click();
	await expect
		.poll(async () => desktop(page))
		.toMatchObject({
			ok: true,
			value: {name: NAME, role: 'engineer'},
		});
});

test('the profile survives a restart and never reaches the app output', async () => {
	await page.evaluate(
		name =>
			(window as unknown as {desktop: DesktopApi}).desktop.profile.update({
				name,
				role: 'engineer',
			}),
		NAME,
	);
	await pick(file('restart.png', quarteredPng(96, 96)));
	expect(
		await page.evaluate(() =>
			(
				window as unknown as {desktop: DesktopApi}
			).desktop.profile.chooseAvatarImage(),
		),
	).toMatchObject({ok: true, value: {avatar: {kind: 'image'}}});
	const before = await desktop(page);
	expect(before).toMatchObject({
		ok: true,
		value: {name: NAME, role: 'engineer', avatar: {kind: 'image'}},
	});
	await app.close();
	await launch();
	await expect(
		page.getByRole('button', {name: 'settings', exact: true}),
	).toBeVisible();
	expect(await desktop(page)).toEqual(before);
	const dialog = await openProfile();
	await expect(
		dialog.getByRole('textbox', {name: 'name', exact: true}),
	).toHaveValue(NAME);
	await expect(dialog.getByRole('radio', {name: 'engineer'})).toHaveAttribute(
		'aria-checked',
		'true',
	);
	await expect(
		dialog.getByRole('img', {name: 'your uploaded avatar'}),
	).toBeVisible();
	expect(await page.content()).not.toContain('profile-avatar.png');
	await app.close();
	expect(output).not.toContain(NAME);
	expect(output).not.toContain('restart.png');
});
