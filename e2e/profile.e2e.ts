import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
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

const userData = () => path.join(work, 'profile');
const avatarFile = () => path.join(userData(), 'profile-avatar.png');
const avatarFiles = () =>
	readdirSync(userData()).filter(name => name.startsWith('profile-avatar'));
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

// The window's minimum width.
const NARROWEST = 640;

const contentSize = () =>
	app.evaluate(({BrowserWindow}) =>
		BrowserWindow.getAllWindows()[0].getContentSize(),
	);

async function resize(width: number, height: number) {
	await app.evaluate(
		({BrowserWindow}, size) =>
			BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]),
		[width, height],
	);
	await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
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

test('DEC-59 editing the profile only updates the preview until Save changes', async () => {
	const dialog = await openProfile();
	const before = await desktop(page);
	const name = dialog.getByRole('textbox', {name: 'name', exact: true});
	await name.fill('Jane Doe');
	await dialog.getByRole('radio', {name: 'designer'}).click();
	const avatar = dialog.getByRole('img', {name: 'your generated avatar'});
	const start = await avatar.getAttribute('src');
	await dialog.getByRole('button', {name: 'randomise'}).click();
	await expect(avatar).not.toHaveAttribute('src', String(start));
	expect(await desktop(page)).toEqual(before);
	const save = dialog.getByRole('button', {name: 'Save changes'});
	await expect(save).toBeEnabled();
	await dialog.getByRole('button', {name: 'Discard'}).click();
	await expect(avatar).toHaveAttribute('src', String(start));
	await expect(name).toHaveValue('');
	await expect(dialog.getByRole('radio', {checked: true})).toHaveCount(0);
	await expect(save).toBeDisabled();
	await name.fill('Jane Doe');
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await openProfile();
	await expect(name).toHaveValue('');
	expect(await desktop(page)).toEqual(before);
});

test('the profile section shows a square generated avatar that randomise replaces', async () => {
	const dialog = await openProfile();
	const avatar = dialog.getByRole('img', {name: 'your generated avatar'});
	await expect(avatar).toBeVisible();
	await expect(avatar).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
	await expect(avatar).toHaveCSS('border-radius', '6px');
	expect(
		await avatar.evaluate(image => image.getBoundingClientRect().width),
	).toBe(42);
	const svg = Buffer.from(
		String(await avatar.getAttribute('src')).split(',')[1],
		'base64',
	).toString();
	expect(svg).not.toMatch(/<circle|clip-path/);
	const before = await avatar.getAttribute('src');
	await dialog.getByRole('button', {name: 'randomise', exact: true}).click();
	await expect(avatar).not.toHaveAttribute('src', String(before));
	await expect(dialog.getByRole('button', {name: /randomize/i})).toHaveCount(0);
	await expect(
		dialog.getByText(
			'your profile stays on this device and is never sent anywhere.',
		),
	).toBeVisible();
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

test('checking the name when the field loses focus never moves the role being clicked', async () => {
	const [width, height] = await contentSize();
	try {
		// The narrowest window wraps the longer feedback onto two lines.
		for (const size of [width, NARROWEST]) {
			await resize(size, height);
			const dialog = await openProfile();
			const name = dialog.getByRole('textbox', {name: 'name', exact: true});
			const roles = dialog.getByRole('radiogroup', {name: 'role'});
			const designer = roles.getByRole('radio', {name: 'designer'});
			// The note only shows for a change from a saved name.
			await name.fill(NAME);
			const save = dialog.getByRole('button', {name: 'Save changes'});
			if (await save.isEnabled()) await save.click();
			await expect
				.poll(async () => desktop(page))
				.toMatchObject({ok: true, value: {name: NAME}});
			await name.fill('   ');
			await expect(
				dialog.getByText('Unsaved changes').filter({visible: true}),
			).toBeVisible();
			const before = await designer.boundingBox();
			if (!before) throw new Error('The designer role is not on screen');
			await page.mouse.move(
				before.x + before.width / 2,
				before.y + before.height - 2,
			);
			await page.mouse.down();
			await expect(dialog.getByRole('alert')).toHaveText('enter a name.');
			expect(await designer.boundingBox(), `at ${size}px`).toEqual(before);
			await page.mouse.up();
			await expect(designer).toHaveAttribute('aria-checked', 'true');

			await name.fill(NAME);
			await roles.getByRole('radio', {name: 'engineer'}).click();
			if (await save.isEnabled()) await save.click();
			await expect
				.poll(async () => desktop(page))
				.toMatchObject({ok: true, value: {name: NAME, role: 'engineer'}});
			await expect(dialog.getByRole('alert')).toHaveCount(0);
			await page.keyboard.press('Escape');
			await expect(dialog).toHaveCount(0);
		}
	} finally {
		await resize(width, height);
	}
});

test('role names stay whole and inside the section at the narrowest window', async () => {
	const [width, height] = await contentSize();
	try {
		await resize(NARROWEST, height);
		const dialog = await openProfile();
		const roles = dialog.getByRole('radiogroup', {name: 'role'});
		const engineer = roles.getByRole('radio', {name: 'engineer'});
		await engineer.click();
		await expect(engineer).toHaveAttribute('aria-checked', 'true');
		const clearRole = dialog.getByRole('button', {name: 'clear role'});
		await expect(clearRole.locator('svg')).toBeVisible();
		const group = await roles.boundingBox();
		const clear = await clearRole.boundingBox();
		if (!group || !clear) throw new Error('Missing role controls');
		expect(clear.x).toBeGreaterThan(group.x + group.width);
		expect(clear.y + clear.height / 2).toBeCloseTo(group.y + group.height / 2);
		const lines = await roles.getByRole('radio').evaluateAll(radios =>
			radios.map(radio => {
				const text = document.createRange();
				text.selectNodeContents(radio);
				return text.getClientRects().length;
			}),
		);
		expect(lines).toEqual([1, 1, 1, 1]);
		const outside = await dialog
			.getByRole('region', {name: 'your profile'})
			.evaluate(section => {
				const box = section.getBoundingClientRect();
				return [...section.querySelectorAll('button, input, img')]
					.filter(control => {
						const edge = control.getBoundingClientRect();
						return edge.left < box.left - 0.5 || edge.right > box.right + 0.5;
					})
					.map(control => control.textContent || control.tagName);
			});
		expect(outside).toEqual([]);
	} finally {
		await resize(width, height);
	}
});
test('an uploaded image becomes a private 256 pixel square PNG, and bad files are refused', async () => {
	const dialog = await openProfile();
	const generated = dialog.getByRole('img', {name: 'your generated avatar'});
	await expect(generated).toBeVisible();

	await pick(file('landscape.png', quarteredPng(640, 480)));
	await dialog.getByRole('button', {name: 'upload image'}).click();
	const uploaded = dialog.getByRole('img', {name: 'your uploaded avatar'});
	await expect(uploaded).toHaveAttribute('src', /^data:image\/png;base64,/);
	const png = Buffer.from(
		String(await uploaded.getAttribute('src')).split(',')[1],
		'base64',
	);
	expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([256, 256]);
	expect(avatarFiles()).toEqual([]);
	const save = dialog.getByRole('button', {name: 'Save changes'});
	await save.click();
	await expect(dialog.getByText('Saved', {exact: true})).toBeVisible();
	expect(avatarFiles()).toEqual(['profile-avatar.png']);
	expect(readFileSync(avatarFile()).equals(png)).toBe(true);
	if (process.platform !== 'win32')
		expect(statSync(avatarFile()).mode & 0o777).toBe(0o600);

	const large = Buffer.alloc(5 * 1024 * 1024 + 1);
	quarteredPng(64, 64).copy(large);
	const refusals: Array<[string, string]> = [
		[file('large.png', large), 'choose an image of 5 MB or less.'],
		[file('notes.png', 'not an image'), 'choose a PNG or JPEG image.'],
		[
			file('vector.png', '<svg xmlns="http://www.w3.org/2000/svg"/>'),
			'choose a PNG or JPEG image.',
		],
		[
			file('tiny.png', quarteredPng(16, 16)),
			'choose an image between 32 and 4,096 pixels on each side.',
		],
	];
	for (const [chosen, message] of refusals) {
		await pick(chosen);
		await dialog.getByRole('button', {name: 'upload image'}).click();
		await expect(dialog.getByRole('alert')).toHaveText(message);
		await expect(uploaded).toHaveAttribute(
			'src',
			`data:image/png;base64,${png.toString('base64')}`,
		);
	}
	expect(avatarFiles()).toEqual(['profile-avatar.png']);
	expect(readFileSync(avatarFile()).equals(png)).toBe(true);

	await pick(null);
	await dialog.getByRole('button', {name: 'upload image'}).click();
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	expect(readFileSync(avatarFile()).equals(png)).toBe(true);

	const jpeg = await app.evaluate(
		({nativeImage}, source) =>
			nativeImage
				.createFromBuffer(Buffer.from(source, 'base64'))
				.toJPEG(85)
				.toString('base64'),
		quarteredPng(480, 640).toString('base64'),
	);
	await pick(file('portrait.jpg', Buffer.from(jpeg, 'base64')));
	await dialog.getByRole('button', {name: 'upload image'}).click();
	await expect(uploaded).not.toHaveAttribute(
		'src',
		`data:image/png;base64,${png.toString('base64')}`,
	);
	expect(avatarFiles()).toEqual(['profile-avatar.png']);
	expect(readFileSync(avatarFile()).equals(png)).toBe(true);
	await save.click();
	await expect(dialog.getByText('Saved', {exact: true})).toBeVisible();
	expect(readFileSync(avatarFile()).equals(png)).toBe(false);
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
	expect(output).not.toContain('landscape.png');
	expect(output).not.toContain('portrait.jpg');
	expect(output).not.toContain('restart.png');
});
