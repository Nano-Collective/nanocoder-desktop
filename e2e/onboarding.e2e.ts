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
import type {DesktopApi} from '@/shared/desktop-api';
import {choose, expectValue} from './qa/dropdown';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolderButton} from './qa/open-folder';
import {visibleTextContrast} from './qa/ui-contrast';

const LOGO = path.resolve(
	import.meta.dirname,
	'../source/renderer/assets/nano-collective-avatar.png',
);

let work: string;
const running = new Set<ElectronApplication>();

test.beforeAll(() => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-onboard-')));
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
});

test.afterEach(async () => {
	await Promise.allSettled([...running].map(app => app.close()));
	running.clear();
});

test.afterAll(() => {
	if (work) rmSync(work, {recursive: true, force: true});
});

// Each test passes its own temporary profile folder, so relaunching it keeps the saved state.
async function launch(profile: string): Promise<{
	app: ElectronApplication;
	page: Page;
}> {
	const app = await electron.launch(
		{
			args: ['.', `--user-data-dir=${profile}`],
			env: qaEnvironment(process.env, {
				cliPath: path.join(work, 'nanocoder/dist/cli.js'),
				nodePath: process.execPath,
			}),
		},
		{firstRun: true},
	);
	running.add(app);
	return {app, page: await app.firstWindow()};
}

function desktop(page: Page) {
	return page.evaluate(async () => {
		const api = (window as unknown as {desktop: DesktopApi}).desktop;
		return {
			settings: await api.getSettings({}),
			profile: await api.profile.get(),
		};
	});
}

async function expectReadableInBothThemes(page: Page) {
	const chosen = await page.evaluate(
		() => document.documentElement.dataset.theme ?? 'dark',
	);
	for (const theme of ['dark', 'light']) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
	await page.evaluate(value => {
		document.documentElement.dataset.theme = value;
	}, chosen);
}

const workspace = (page: Page) =>
	page.getByRole('heading', {name: 'What should we work on?', exact: true});
const progress = (page: Page) =>
	page.getByRole('progressbar', {name: 'setup progress'});

test('native window controls share the setup and workspace headers', async () => {
	const {page} = await launch(mkdtempSync(path.join(work, 'title-bar-')));
	await expect(progress(page)).toBeVisible();
	const area = await page.locator('.onboarding').evaluate(element => {
		const {windowControlsOverlay} = navigator as Navigator & {
			windowControlsOverlay: {getTitlebarAreaRect(): DOMRect};
		};
		const {left, right, height} = windowControlsOverlay.getTitlebarAreaRect();
		return {
			left,
			right,
			height,
			width: innerWidth,
			drag: getComputedStyle(element, '::before').getPropertyValue(
				'app-region',
			),
		};
	});
	expect(area.height).toBeGreaterThan(0);
	expect(area.left > 0 || area.right < area.width).toBe(true);
	expect(area.drag).toBe('drag');
	await page.getByRole('button', {name: 'skip setup'}).click();
	await expect(workspace(page)).toBeVisible();
	const logo = page.locator('.shell-brand img');
	expect((await logo.boundingBox())?.y).toBeGreaterThanOrEqual(area.height);
	await expect(page.locator('.shell-title-bar')).toHaveCSS(
		'app-region',
		'drag',
	);
	const palette = page.getByRole('button', {
		name: 'command palette',
		exact: true,
	});
	const bounds = await palette.boundingBox();
	if (!bounds) throw new Error('Missing command palette button');
	expect(bounds.x + bounds.width).toBeLessThanOrEqual(area.right);
	await page.getByRole('button', {name: 'collapse sidebar'}).click();
	await page.getByRole('button', {name: 'hide sidebar'}).click();
	const toggle = page.getByRole('button', {name: 'show sidebar'});
	await expect(toggle).toHaveCSS('app-region', 'no-drag');
	expect((await toggle.boundingBox())?.x).toBeGreaterThanOrEqual(area.left);
	await toggle.click();
	await page.getByRole('button', {name: 'expand sidebar'}).click();
	await expect(logo).toBeVisible();
	await expect(page.locator('.shell-brand-title')).toHaveCount(0);
});

test('a first run walks welcome, preferences and profile into the workspace', async () => {
	const profile = mkdtempSync(path.join(work, 'walk-'));
	const {app, page} = await launch(profile);
	const welcome = page.getByRole('heading', {
		name: 'Your local coding workspace',
	});
	await expect(welcome).toBeFocused();
	await expect(progress(page)).toHaveAttribute('aria-valuetext', 'step 1 of 3');
	await expect(
		page.getByText('Nanocoder Desktop', {exact: true}),
	).toBeVisible();
	await expect(workspace(page)).toHaveCount(0);
	await expectReadableInBothThemes(page);

	await page.keyboard.press('Enter');
	await expect(
		page.getByRole('heading', {name: 'Make it yours'}),
	).toBeFocused();
	await expect(progress(page)).toHaveAttribute('aria-valuetext', 'step 2 of 3');
	await expectReadableInBothThemes(page);

	const theme = page.getByRole('radiogroup', {name: 'theme'});
	await theme.getByRole('radio', {name: 'light'}).click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await theme.getByRole('radio', {name: 'light'}).press('ArrowRight');
	await expect(theme.getByRole('radio', {name: 'system'})).toBeFocused();
	await expect(theme.getByRole('radio', {name: 'system'})).toHaveAttribute(
		'aria-checked',
		'true',
	);
	await theme.getByRole('radio', {name: 'system'}).press('ArrowLeft');
	await expect(theme.getByRole('radio', {name: 'light'})).toHaveAttribute(
		'aria-checked',
		'true',
	);

	const font = page.getByRole('combobox', {name: 'body font'});
	await font.click();
	await expect(
		page.getByRole('option', {
			name:
				process.platform === 'darwin'
					? 'platform default · SF Pro'
					: 'platform default · Inter',
		}),
	).toBeVisible();
	await font.press('Escape');
	await choose(font, 'Geist');
	await expectValue(font, 'Geist');
	await expect(page.locator('html')).toHaveAttribute('data-body-font', 'Geist');
	// Enter on a control keeps its own meaning and does not leave the step.
	await font.press('Enter');
	await font.press('Escape');
	await expect(progress(page)).toHaveAttribute('aria-valuetext', 'step 2 of 3');

	await page
		.getByRole('radiogroup', {name: 'default mode'})
		.getByRole('radio', {name: 'plan'})
		.click();
	await expect
		.poll(async () => (await desktop(page)).settings)
		.toMatchObject({
			ok: true,
			value: {
				theme: 'light',
				bodyFont: 'Geist',
				defaultMode: 'plan',
				onboardingCompleted: false,
			},
		});

	await page.getByRole('button', {name: 'back', exact: true}).click();
	await expect(welcome).toBeFocused();
	await page.getByRole('button', {name: 'get started'}).click();
	await page.getByRole('button', {name: 'continue'}).click();

	await expect(page.getByRole('heading', {name: 'Your profile'})).toBeFocused();
	await expect(progress(page)).toHaveAttribute('aria-valuetext', 'step 3 of 3');
	const avatar = page.getByRole('img', {
		name: /^your (generated|uploaded) avatar$/,
	});
	await expect(avatar).toHaveAttribute('data-kind', 'generated');
	await expectReadableInBothThemes(page);

	await app.evaluate(({dialog}) => {
		dialog.showOpenDialog = (async () => ({
			canceled: true,
			filePaths: [],
		})) as typeof dialog.showOpenDialog;
	});
	const generated = await avatar.getAttribute('src');
	await page.getByRole('button', {name: 'upload image'}).click();
	await expect(page.getByRole('button', {name: 'upload image'})).toBeEnabled();
	await expect(avatar).toHaveAttribute('src', generated ?? '');
	await expect(page.getByRole('alert')).toHaveCount(0);

	// The picker stays open until released, so the step can be checked while an upload is pending.
	await app.evaluate(({dialog}, file) => {
		const held = globalThis as {releasePicker?: () => void};
		dialog.showOpenDialog = (() =>
			new Promise(resolve => {
				held.releasePicker = () =>
					resolve({canceled: false, filePaths: [file]});
			})) as typeof dialog.showOpenDialog;
	}, LOGO);
	await page.getByRole('button', {name: 'upload image'}).click();
	for (const control of [
		page.getByRole('button', {name: 'upload image'}),
		page.getByRole('button', {name: 'randomise'}),
		page.getByRole('radio', {name: 'designer'}),
		page.getByRole('button', {name: 'enter workspace'}),
	])
		await expect(control).toBeDisabled();
	await app.evaluate(() =>
		(globalThis as {releasePicker?: () => void}).releasePicker?.(),
	);
	await expect(avatar).toHaveAttribute('data-kind', 'image');
	await expect(
		page.getByRole('button', {name: 'enter workspace'}),
	).toBeEnabled();
	await expect(page.getByRole('button', {name: 'upload image'})).toBeFocused();
	await page.getByRole('button', {name: 'randomise'}).click();
	await expect(avatar).toHaveAttribute('data-kind', 'generated');

	await page.getByRole('heading', {name: 'Your profile'}).focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toHaveText('enter a name.');
	const name = page.getByRole('textbox', {name: 'name'});
	await expect(name).toBeFocused();
	await expect(name).toHaveAttribute('aria-invalid', 'true');
	await expectReadableInBothThemes(page);
	await name.fill('Sam Example');
	await expect(page.getByRole('alert')).toHaveCount(0);
	const roles = page.getByRole('radiogroup', {name: 'role'});
	const researcher = roles.getByRole('radio', {name: 'researcher'});
	const before = await roles.boundingBox();
	await researcher.click();
	const clearRole = page.getByRole('button', {name: 'clear role'});
	await expect(clearRole.locator('svg')).toBeVisible();
	expect(await roles.boundingBox()).toEqual(before);
	await expect(researcher).toHaveCSS('box-shadow', 'none');
	const other = roles.getByRole('radio', {name: 'other'});
	const idleBorder = await other.evaluate(
		button => getComputedStyle(button).borderColor,
	);
	await expect(researcher).not.toHaveCSS('border-color', idleBorder);
	const choice = await other.boundingBox();
	const clear = await clearRole.boundingBox();
	if (!choice || !clear) throw new Error('Missing role controls');
	const input = await name.boundingBox();
	if (!input) throw new Error('Missing name field');
	expect(clear.height).toBe(input.height);
	expect(clear.x + clear.width).toBeCloseTo(input.x + input.width);
	expect(clear.x).toBeGreaterThan(choice.x + choice.width);
	expect(clear.y + clear.height / 2).toBeCloseTo(choice.y + choice.height / 2);
	await clearRole.click();
	await expect(roles.getByRole('radio', {checked: true})).toHaveCount(0);
	await expect(roles.getByRole('radio', {name: 'engineer'})).toBeFocused();
	await roles.getByRole('radio', {name: 'designer'}).click();
	await name.press('Enter');

	await expect(workspace(page)).toBeVisible();
	const saved = await desktop(page);
	expect(saved.settings).toMatchObject({
		ok: true,
		value: {onboardingCompleted: true, theme: 'light'},
	});
	expect(saved.profile).toMatchObject({
		ok: true,
		value: {name: 'Sam Example', role: 'designer', avatar: {kind: 'generated'}},
	});
	await app.close();
	running.delete(app);

	const again = await launch(profile);
	await expect(workspace(again.page)).toBeVisible();
	await expect(
		again.page.getByRole('main', {name: 'set up Nanocoder Desktop'}),
	).toHaveCount(0);

	const folder = mkdtempSync(path.join(work, 'project-'));
	await again.app.evaluate(({dialog}, root) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [root],
		})) as typeof dialog.showOpenDialog;
	}, folder);
	await openProjectFolderButton(again.page).click();
	await expect(
		again.page.getByRole('textbox', {name: 'message', exact: true}),
	).toBeEnabled();
	await expectValue(
		again.page.getByRole('combobox', {
			name: 'mode for this thread',
			exact: true,
		}),
		'plan',
	);
});

test('skip leaves at once, drops a typed name and is remembered', async () => {
	const profile = mkdtempSync(path.join(work, 'skip-'));
	const {app, page} = await launch(profile);
	await page.getByRole('button', {name: 'get started'}).click();
	await expect(progress(page)).toHaveAttribute('aria-valuetext', 'step 2 of 3');
	await page.getByRole('button', {name: 'continue'}).click();
	await page.getByRole('textbox', {name: 'name', exact: true}).fill('Not Kept');
	await page.getByRole('button', {name: 'skip setup'}).click();
	await expect(workspace(page)).toBeVisible();
	const saved = await desktop(page);
	expect(saved.settings).toMatchObject({
		ok: true,
		value: {onboardingCompleted: true, theme: 'dark', defaultMode: 'normal'},
	});
	expect(saved.profile).toMatchObject({ok: true, value: {name: null}});

	await page.getByRole('button', {name: 'settings', exact: true}).click();
	const settings = page.getByRole('dialog', {name: 'settings', exact: true});
	await settings.getByRole('tab', {name: 'profile', exact: true}).click();
	const name = settings.getByRole('textbox', {name: 'name', exact: true});
	await expect(name).toHaveValue('');
	await name.focus();
	await page.keyboard.press('Escape');
	await expect(settings).toHaveCount(0);
	expect((await desktop(page)).profile).toMatchObject({
		ok: true,
		value: {name: null},
	});
	await app.close();
	running.delete(app);

	const again = await launch(profile);
	await expect(workspace(again.page)).toBeVisible();
});

test('the halftone glows, and holds still under reduced motion', async () => {
	const profile = mkdtempSync(path.join(work, 'motion-'));
	const {page} = await launch(profile);
	await page.emulateMedia({reducedMotion: 'no-preference'});
	const canvas = page.locator('canvas.onboarding-halftone');
	await expect(canvas).toHaveAttribute('data-motion', 'live');
	await expect
		.poll(() =>
			canvas.evaluate((element: HTMLCanvasElement) => {
				const pixels = element
					.getContext('2d')
					?.getImageData(0, 0, element.width, element.height).data;
				let lit = 0;
				for (let index = 3; index < (pixels?.length ?? 0); index += 4)
					if (pixels?.[index]) lit++;
				return lit;
			}),
		)
		.toBeGreaterThan(0);

	// Counts animation frames rather than time, and reports whether the picture changed.
	const changesWithin = (frames: number) =>
		canvas.evaluate(async (element: HTMLCanvasElement, count) => {
			const first = element.toDataURL();
			for (let frame = 0; frame < count; frame++) {
				await new Promise(resolve => requestAnimationFrame(resolve));
				if (element.toDataURL() !== first) return true;
			}
			return false;
		}, frames);
	expect(await changesWithin(120)).toBe(true);

	await page.emulateMedia({reducedMotion: 'reduce'});
	await expect(canvas).toHaveAttribute('data-motion', 'still');
	expect(await changesWithin(30)).toBe(false);
	await page.emulateMedia({reducedMotion: 'no-preference'});
	await expect(canvas).toHaveAttribute('data-motion', 'live');
});
