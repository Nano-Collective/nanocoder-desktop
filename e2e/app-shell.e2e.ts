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
import {build} from 'vite';
import {commandModifier} from '@/renderer/overlay-model';
import type {DesktopApi} from '@/shared/desktop-api';
import {choose, expectValue} from './qa/dropdown';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {
	openFolderFromPalette,
	openProjectFolderButton,
	startFolderFromPalette,
} from './qa/open-folder';
import {expectRuntimeProcess, openRuntimeSettings} from './qa/runtime-settings';
import type {mountShellFixture} from './qa/shell-harness';
import {turnEnded} from './qa/turn-state';
import {visibleTextContrast} from './qa/ui-contrast';
import {openWorkbenchTab} from './qa/workbench';

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-shell-')));
const cli = path.join(work, 'nanocoder/dist/cli.js');
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
	mkdirSync(path.dirname(cli), {recursive: true});
	copyFileSync('source/main/nanocoder/fixtures/fake-nanocoder.mjs', cli);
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
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	page = await app.firstWindow();
});

test.afterAll(async () => {
	await app?.close();
	rmSync(work, {recursive: true, force: true});
});

function project(name: string, mode = 'ok'): string {
	const folder = path.join(work, name);
	mkdirSync(folder);
	writeFileSync(path.join(folder, '.fake-nanocoder'), mode);
	return folder;
}

async function open(folder: string | null) {
	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: folder === null,
			filePaths: folder ? [folder] : [],
		})) as typeof dialog.showOpenDialog;
	}, folder);
	if (!folder) return startFolderFromPalette(page);
	await openFolderFromPalette(page, folder);
	await expect(
		page.getByRole('textbox', {name: 'message', exact: true}),
	).toBeEnabled();
	if (folder) await expectConnectedAgent(folder);
}

async function expectConnectedAgent(text: string) {
	const setup = await openRuntimeSettings(page);
	await expect(setup.locator('.runtime-rows')).toContainText(text);
	await page.keyboard.press('Escape');
	await expect(setup).toBeHidden();
}

test('CHAT-10 model preparation with no offers leaves accessible setup guidance and keeps the draft', async () => {
	await open(project('empty-model-list'));
	const draft = page.getByRole('textbox', {name: 'message', exact: true});
	await draft.fill('keep this draft');
	const trigger = page.getByRole('button', {name: /model and provider/});
	await trigger.click();
	const help = page.locator('.composer-model-help');
	await expect(help).toBeVisible();
	await expect(help).toContainText('/settings providers');
	await page.keyboard.press('Escape');
	await expect(help).toBeHidden();
	await expect(trigger).toBeFocused();
	await trigger.press('Enter');
	await expect(help).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(draft).toHaveValue('keep this draft');
});

test('Runtime reports child exit, not unrelated provider failure, in both themes', async () => {
	for (const theme of ['dark', 'light']) {
		await page.emulateMedia({reducedMotion: 'reduce'});
		await page.evaluate(theme => {
			document.documentElement.dataset.theme = theme;
		}, theme);
		const folder = project(`exit-${theme}`, 'die-in-turn');
		await open(folder);
		await expect(
			page.locator('.shell-header-actions [role="status"]'),
		).toHaveCount(0);
		await expectRuntimeProcess(page, '✓ ACP connected');
		await page.getByRole('textbox', {name: 'message'}).fill('fixture exit');
		await page.getByRole('button', {name: 'send', exact: true}).click();
		await expect(page.getByRole('alert')).toContainText(
			'Nanocoder stopped during the turn',
		);
		await expect(page.locator('.ui-badge--failed')).toBeVisible();
		await expectRuntimeProcess(page, '× ACP exited (3)');
		await expect(page.locator('.ui-badge--success')).toHaveCount(0);
		await open(project(`provider-${theme}`, 'prompt-error'));
		await page
			.getByRole('textbox', {name: 'message'})
			.fill('fixture provider error');
		await page.getByRole('button', {name: 'send', exact: true}).click();
		await expect(page.getByRole('alert')).toContainText(
			'could not finish the turn',
		);
		await expect(page.locator('.ui-badge--failed')).toBeVisible();
		await expectRuntimeProcess(page, '✓ ACP connected');
		writeFileSync(path.join(folder, '.fake-nanocoder'), 'ok');
		await open(folder);
		await expectRuntimeProcess(page, '✓ ACP connected');
	}
});

test('Runtime stays scoped when a picker is cancelled or another project stops', async () => {
	await page.evaluate(() => {
		const roots = new Map<string, string>();
		Object.assign(window, {shellProjectIds: roots});
		(window as unknown as {desktop: DesktopApi}).desktop.onProjectEvent(
			event => {
				if (event.type === 'supervisor' && event.state.agent)
					roots.set(event.state.agent.root, event.projectId);
			},
		);
	});
	const first = project('scoped-a');
	await open(first);
	await expectRuntimeProcess(page, '✓ ACP connected');
	await open(null);
	await expectConnectedAgent(first);
	await expectRuntimeProcess(page, '✓ ACP connected');
	const second = project('scoped-b');
	await open(second);
	const result = await page.evaluate(async root => {
		const projectId = (
			window as unknown as {shellProjectIds: Map<string, string>}
		).shellProjectIds.get(root);
		if (!projectId) throw new Error('Missing scoped project');
		return (window as unknown as {desktop: DesktopApi}).desktop.stopProject({
			projectId,
		});
	}, first);
	expect(result.ok).toBe(true);
	await expectRuntimeProcess(page, '✓ ACP connected');
});

test('ACP readiness is replayed on reopening after a renderer reload', async () => {
	const folder = project('replay');
	await open(folder);
	await expectRuntimeProcess(page, '✓ ACP connected');
	await page.reload();
	await expectRuntimeProcess(page, '✓ ACP connected');
});

test('the window will not shrink until the header clips, and the header actions stay clear of the title (QA-04)', async () => {
	await open(project(`long-${'x'.repeat(120)}`));
	try {
		await app.evaluate(({BrowserWindow}) => {
			BrowserWindow.getAllWindows()[0].setContentSize(320, 700);
		});
		await expect
			.poll(() =>
				page.evaluate(() => {
					const actions = document
						.querySelector('.shell-header-actions')
						?.getBoundingClientRect();
					const identity = document.querySelector('.shell-identity');
					if (!actions || !identity) throw new Error('Missing header region');
					return {
						narrow: innerWidth < 700,
						actionsFit: actions.right <= innerWidth,
						// The title row keeps room for its title and menu, on its own line if need be.
						identityRoomy: identity.getBoundingClientRect().width >= 176,
						identityClear: [...identity.children].every(part => {
							const box = part.getBoundingClientRect();
							return (
								box.right <= actions.left ||
								box.left >= actions.right ||
								box.bottom <= actions.top ||
								box.top >= actions.bottom
							);
						}),
					};
				}),
			)
			.toEqual({
				narrow: true,
				actionsFit: true,
				identityRoomy: true,
				identityClear: true,
			});
	} finally {
		await app.evaluate(({BrowserWindow}) => {
			BrowserWindow.getAllWindows()[0].setContentSize(1240, 900);
		});
	}
});

test('shell geometry and pinned composer follow all three widths without an empty inspector', async () => {
	await open(project('layout'));
	const stream = page.locator('main.shell-stream');
	await expect(stream).toHaveAttribute('data-composer-placement', 'centred');
	const footer = stream.locator('.shell-conversation-footer');
	await expect
		.poll(() => footer.evaluate(el => el.scrollHeight - el.clientHeight))
		.toBe(0);
	await page.getByRole('textbox', {name: 'message'}).fill('check the layout');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	const allow = page.getByRole('radio', {name: 'Allow', exact: true});
	await expect(allow).toBeVisible();
	await allow.press('1');
	await expect(turnEnded(page)).toBeVisible();
	await expect(stream).toHaveAttribute('data-composer-placement', 'bottom');
	await page.emulateMedia({reducedMotion: 'reduce'});
	const platform = await page.evaluate(() => navigator.platform);
	const palette = page.getByRole('button', {
		name: 'command palette',
		exact: true,
	});
	await expect(palette).toHaveAttribute(
		'title',
		`Command palette (${commandModifier(platform)}K)`,
	);
	await expect(palette).toHaveAttribute(
		'aria-keyshortcuts',
		platform.startsWith('Mac') ? 'Meta+K' : 'Control+K',
	);
	await page.evaluate(() => {
		const fixture = document.createElement('div');
		fixture.id = 'shell-layout-fixture';
		fixture.style.height = '2000px';
		document.querySelector('.technical-gate')?.append(fixture);
	});
	try {
		for (const theme of ['dark', 'light']) {
			await page.evaluate(theme => {
				document.documentElement.dataset.theme = theme;
			}, theme);
			for (const width of [1240, 1050, 1020, 840, 841, 839]) {
				await page.setViewportSize({width, height: 900});
				const railWidth = width < 1024 ? 71 : 260;
				await expect(page.locator('.shell-project-rail')).toHaveCSS(
					'width',
					`${railWidth - 12}px`,
				);
				await expect(page.locator('.shell-workbench')).toHaveCount(0);
				const geometry = await page.evaluate(() => {
					const measure = (selector: string) => {
						const element = document.querySelector(selector);
						if (!element) throw new Error('Missing shell region');
						const rect = element.getBoundingClientRect();
						return {
							x: rect.x,
							y: rect.y,
							width: rect.width,
							height: rect.height,
							bottom: rect.bottom,
						};
					};
					const padding = (selector: string) => {
						const element = document.querySelector(selector);
						if (!element) throw new Error('Missing shell region');
						const style = getComputedStyle(element);
						return [style.paddingLeft, style.paddingRight];
					};
					const scroll = document.querySelector('.shell-stream-scroll');
					if (!scroll) throw new Error('Missing stream scroll region');
					const firstRow = document.querySelector(
						'.technical-gate > :first-child',
					);
					const readingOffset =
						(firstRow?.getBoundingClientRect().top ?? 0) -
						scroll.getBoundingClientRect().top +
						scroll.scrollTop;
					const tools =
						document.querySelector('.shell-stream-tools')?.childElementCount ??
						0;
					scroll.scrollTop = scroll.scrollHeight;
					const fixtureBottom =
						document
							.getElementById('shell-layout-fixture')
							?.getBoundingClientRect().bottom ?? 0;
					return {
						readingOffset,
						bottomGap: scroll.getBoundingClientRect().bottom - fixtureBottom,
						tools,
						rail: measure('.shell-project-rail'),
						stream: measure('.shell-stream'),
						composer: measure('.composer-options'),
						header: measure('.shell-title-bar'),
						title: measure('.shell-identity h2'),
						palette: measure('.shell-header-actions > button:last-child'),
						paletteIcon: measure('[aria-label="command palette"] svg'),
						mode: measure('.shell-mode'),
						menu: measure('.shell-menu-button'),
						reading: measure('.technical-gate'),
						scrollPadding: padding('.shell-stream-scroll'),
						footerPadding: padding('.shell-conversation-footer'),
						composerGap:
							(document
								.querySelector('.shell-composer')
								?.getBoundingClientRect().top ?? 0) -
							scroll.getBoundingClientRect().bottom,
						scrolls: scroll.scrollHeight > scroll.clientHeight,
						overflows: document.documentElement.scrollWidth > innerWidth,
					};
				});
				expect(geometry.rail.width).toBe(railWidth - 12);
				expect(geometry.stream.x).toBe(railWidth + 5);
				expect(geometry.stream.width).toBe(width - railWidth - 5);
				expect(geometry.composer.bottom).toBe(890);
				expect(geometry.header.height).toBe(52);
				expect(geometry.title.y).toBeCloseTo(14, 1);
				expect(geometry.palette.width).toBe(width <= 840 ? 30 : 36);
				expect(geometry.paletteIcon.width).toBe(16);
				expect(
					geometry.paletteIcon.x + geometry.paletteIcon.width / 2,
				).toBeCloseTo(geometry.palette.x + geometry.palette.width / 2, 1);
				expect(
					geometry.menu.x -
						(geometry.mode.width
							? geometry.mode.x + geometry.mode.width
							: geometry.title.x + geometry.title.width),
				).toBeCloseTo(8, 1);
				expect(geometry.reading.width).toBeLessThanOrEqual(720);
				if (width >= 1240) {
					expect(geometry.reading.width).toBe(720);
					expect(geometry.composer.width).toBeGreaterThan(
						geometry.reading.width,
					);
				}
				if (geometry.tools === 0)
					expect(geometry.readingOffset).toBeCloseTo(
						width <= 840 ? 15 : width <= 1050 ? 17 : 20,
						0,
					);
				expect(geometry.bottomGap).toBeCloseTo(24, 0);
				expect(geometry.composerGap).toBeCloseTo(0, 1);
				const reading = width <= 840 ? '24px' : width <= 1050 ? '30px' : '40px';
				const column = width <= 840 ? '27px' : reading;
				expect(geometry.scrollPadding).toEqual([column, column]);
				expect(geometry.footerPadding).toEqual(['24px', '24px']);
				if (width <= 840)
					expect(geometry.reading.x - geometry.stream.x).toBeCloseTo(27, 0);
				expect(geometry.scrolls).toBe(true);
				expect(geometry.overflows).toBe(false);
				expect(await visibleTextContrast(page, theme)).toEqual([]);
			}
		}
	} finally {
		await page.evaluate(() =>
			document.getElementById('shell-layout-fixture')?.remove(),
		);
	}
});

test('the compact shell exposes real controls and omits unused later surfaces', async () => {
	await open(project('compact-shell'));
	await page.setViewportSize({width: 1240, height: 900});
	await expect(page.getByRole('banner')).not.toContainText('not built yet');
	await expect(
		page.getByRole('banner').getByRole('button', {name: 'command palette'}),
	).toBeVisible();
	const threads = page.getByRole('region', {name: 'project threads'});
	await expect(
		page.getByRole('button', {name: 'new thread', exact: true}),
	).toBeEnabled();
	await expect(threads.locator('.thread-open')).toHaveCount(0);
	await expect(
		page.locator('.shell-workbench,.shell-bottom-panel,.shell-placeholder'),
	).toHaveCount(0);
	const switcher = page.getByRole('button', {
		name: 'Manage projects',
		exact: true,
	});
	const projects = page.getByRole('dialog', {name: 'your projects'});
	await switcher.click();
	await expect(
		projects.getByRole('region', {name: 'recent projects'}),
	).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(projects).toBeHidden();
});
test('the sidebar toggle stays visible and hiding the sidebar restores split view when panes fit', async () => {
	await open(project('sidebar-split'));
	await page.setViewportSize({width: 1380, height: 820});
	await page.mouse.move(600, 300);
	const toggle = page.locator('.shell-rail-toggle');
	await expect(toggle).toBeVisible();
	await expect(toggle).toHaveCSS('opacity', '1');
	await expect(toggle).toHaveAttribute('aria-label', 'collapse sidebar');
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');

	const message = page.getByRole('textbox', {name: 'message', exact: true});
	await openWorkbenchTab(page, 'files');
	await expect(page.locator('.shell-main-area')).toHaveAttribute(
		'data-split',
		'true',
	);
	await expect(message).toBeVisible();

	await page.setViewportSize({width: 1040, height: 720});
	await page.mouse.move(520, 360);
	await expect(page.locator('.shell-canvas')).toHaveAttribute(
		'data-takeover',
		'true',
	);
	await expect(message).toBeHidden();
	await expect(page.locator('.shell-workbench-resize')).toBeHidden();
	await expect(toggle).toBeVisible();

	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-sidebar',
		'compact',
	);
	await toggle.click();
	await page.mouse.move(520, 360);
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-rail-hidden',
		'true',
	);
	await expect(toggle).toBeVisible();
	await expect(toggle).toHaveCSS('opacity', '1');
	await expect(toggle).toHaveAttribute('aria-label', 'show sidebar');
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(page.locator('.shell-main-area')).toHaveAttribute(
		'data-split',
		'true',
	);
	await expect(page.locator('.shell-canvas')).toHaveAttribute(
		'data-takeover',
		'false',
	);
	await expect(message).toBeVisible();
	await expect(page.locator('.shell-workbench-resize')).toBeVisible();

	await page.setViewportSize({width: 859, height: 720});
	await expect(page.locator('.shell-canvas')).toHaveAttribute(
		'data-takeover',
		'true',
	);
	await expect(message).toBeHidden();

	await page.setViewportSize({width: 1040, height: 720});
	await expect(page.locator('.shell-main-area')).toHaveAttribute(
		'data-split',
		'true',
	);
	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-sidebar',
		'compact',
	);
	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-rail-hidden',
		'false',
	);
	await expect(page.locator('.shell-canvas')).toHaveAttribute(
		'data-takeover',
		'true',
	);
	await page.getByRole('button', {name: 'full screen panel'}).click();
	await expect(toggle).toBeVisible();
	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-sidebar',
		'compact',
	);
	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-sidebar',
		'hidden',
	);
	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-sidebar',
		'compact',
	);
	await toggle.click();
	await expect(page.locator('.app-shell')).toHaveAttribute(
		'data-sidebar',
		'expanded',
	);
	await page.getByRole('button', {name: 'exit full screen'}).click();
	await page.getByRole('button', {name: 'Toggle workbench'}).click();
	await page.setViewportSize({width: 1240, height: 900});
});

test('project actions support arrow keys, scoped commands and focus return', async () => {
	await open(project('project-menu'));
	const trigger = page.getByRole('button', {name: 'Project actions'});
	const menu = page.getByRole('menu', {name: 'Project actions'});
	const folder = page.locator('.project-switch');
	await folder.locator('.project-switch-name').click();
	await expect(folder).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('dialog', {name: 'your projects'})).toBeHidden();
	await folder.locator('.project-folder-mark').click();
	await expect(folder).toHaveAttribute('aria-expanded', 'true');
	await folder.hover();
	await expect(folder).not.toHaveAttribute('title');
	await expect(folder).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	await trigger.press('ArrowDown');
	await expect(menu.getByRole('menuitem')).toHaveText([
		'New thread',
		'Pin',
		'Browse files',
		'Import saved sessions…',
		'Archived threads',
		'Remove from sidebar',
	]);
	await expect(menu.getByRole('menuitem').first()).toBeFocused();
	await page.keyboard.press('End');
	await expect(menu.getByRole('menuitem').last()).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(trigger).toBeFocused();
	await trigger.press('ArrowUp');
	await expect(menu.getByRole('menuitem').last()).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(trigger).toBeFocused();
});

test('keyboard controls remain reachable and visibly focused inside the stream in both themes and all widths', async () => {
	await open(project('keyboard-shell'));
	for (const theme of ['dark', 'light']) {
		await page.evaluate(theme => {
			document.documentElement.dataset.theme = theme;
		}, theme);
		for (const width of [1240, 1020, 840]) {
			await page.setViewportSize({width, height: 900});
			const compact = width < 1024;
			await expect(page.locator('.app-shell')).toHaveAttribute(
				'data-sidebar',
				compact ? 'compact' : 'expanded',
			);
			const input = page.getByRole('textbox', {name: 'message'});
			const palette = page.getByRole('button', {
				name: 'command palette',
				exact: true,
			});
			await palette.focus();
			await page.keyboard.press('Tab');
			await page.keyboard.press('Shift+Tab');
			await expect(palette).toBeFocused();
			await expect(palette).toHaveCSS('outline-width', '2px');
			const switcher = page.getByRole('button', {
				name: 'Manage projects',
				exact: true,
			});
			const projects = page.getByRole('dialog', {name: 'your projects'});
			await switcher.focus();
			await page.keyboard.press('Enter');
			await expect(projects).toBeVisible();
			const rows = projects
				.getByRole('region', {name: 'recent projects'})
				.getByRole('listitem');
			await expect(rows.first()).toBeVisible();
			const dialogOrder = [
				projects.getByRole('button', {name: 'dismiss dialog', exact: true}),
				...(await rows.all()).map(row => row.locator('button')),
				projects.getByRole('button', {name: /add project folder/}),
			];
			await dialogOrder[0].focus();
			for (const [index, control] of dialogOrder.entries()) {
				if (index > 0) await page.keyboard.press('Tab');
				await expect(control).toBeFocused();
				await expect(control).toHaveCSS('outline-width', '2px');
			}
			await page.keyboard.press('Escape');
			await expect(projects).toBeHidden();
			await expect(switcher).toBeFocused();
			const rail = page.getByRole('region', {name: 'project threads'});
			const send = page.getByRole('button', {name: 'send', exact: true});
			const stream = page.getByRole('region', {
				name: 'conversation',
				exact: true,
			});
			const mode = page.getByRole('combobox', {
				name: 'mode for this thread',
				exact: true,
			});
			const focusOrder = [
				page.getByRole('button', {name: 'new thread', exact: true}),
				page.getByRole('button', {name: 'Search', exact: true}),
				openProjectFolderButton(page),
				page.getByRole('button', {name: 'Archived threads', exact: true}),
				...(compact
					? [page.getByRole('button', {name: 'Show threads'}), switcher]
					: [
							page.getByRole('button', {
								name: 'Search threads and commands',
								exact: true,
							}),
							page.getByRole('button', {
								name: 'Tasks and activity',
								exact: true,
							}),
							page.getByRole('button', {
								name: 'Add a project folder',
								exact: true,
							}),
							page.getByRole('button', {name: 'Manage projects', exact: true}),
							...(await page
								.locator(
									'.project-navigation-row:has(.project-other) > button:enabled',
								)
								.all()),
							page.getByRole('button', {name: 'Collapse project threads'}),
							page.getByRole('button', {name: 'Project actions'}),
							page.locator(
								'.project-navigation-row:has(.project-switch) .project-compose',
							),
							...(await rail.locator('.thread-open').all()),
						]),
				page.getByRole('button', {name: 'usage and stats', exact: true}),
				page.getByRole('button', {name: 'settings', exact: true}),
				page.getByRole('button', {name: /profile settings$/}),
				page.getByRole('button', {name: 'thread actions', exact: true}),
				page.getByRole('button', {name: 'Thread details', exact: true}),
				page.getByRole('button', {name: 'Toggle workbench', exact: true}),
				palette,
				...(await page.locator('.conversation-views button').all()),
				stream,
				...((await stream.locator('.turn-ticks button[tabindex="0"]').count())
					? [
							stream.locator('.turn-ticks button[tabindex="0"]'),
							stream.getByRole('button', {name: 'Bookmark turn'}),
						]
					: []),
				...(await page
					.getByRole('button', {name: 'dismiss notice', exact: true})
					.all()),
				...(await stream
					.getByRole('button', {name: 'copy text', exact: true})
					.or(stream.locator('.stream-work > details > summary'))
					.all()),
				input,
				page.getByRole('button', {name: 'Add attachment'}),
				mode,
				page.getByRole('button', {
					name: 'mode and project default details',
					exact: true,
				}),
				...(await page
					.locator('.composer button[aria-label^="model and provider"]:enabled')
					.all()),
				...(await page.getByRole('button', {name: 'Dictate in English'}).all()),
				send,
			];
			await expect(stream).toHaveAccessibleName('conversation');
			await focusOrder[0].focus();
			for (const [index, control] of focusOrder.entries()) {
				if (index > 0) await page.keyboard.press('Tab');
				if (control === input) {
					const latest = page.getByRole('button', {
						name: 'latest',
						exact: true,
					});
					if (
						await latest.evaluateAll(elements =>
							elements.some(element => element === document.activeElement),
						)
					) {
						await expect(latest).toHaveCSS('outline-width', '2px');
						await page.keyboard.press('Tab');
					}
				}
				await expect(control).toBeFocused();
				if (control === input) {
					await expect(input).toHaveCSS('outline-style', 'none');
				} else {
					await expect(control).toHaveCSS('outline-width', '2px');
				}
				if (control === input) {
					await expect(page.locator('.gate-composer')).toHaveCSS(
						'border-color',
						theme === 'dark' ? 'rgb(122, 162, 247)' : 'rgb(0, 0, 238)',
					);
					await input.fill('fixture keyboard check');
				}
			}
			const atEnd = () =>
				stream.evaluate(
					element =>
						element.scrollHeight - element.scrollTop - element.clientHeight <=
						2,
				);
			const latest = page.getByRole('button', {name: 'latest', exact: true});
			// Auto-follow can remove the button as the composer settles.
			await latest.evaluateAll(([button]) => {
				if (button instanceof HTMLButtonElement) button.click();
			});
			await expect.poll(atEnd).toBe(true);
			await page.keyboard.press('Enter');
			const permission = page.getByRole('region', {name: 'permission request'});
			const allow = permission.getByRole('radio', {
				name: 'Allow',
				exact: true,
			});
			const deny = permission.getByRole('radio', {name: 'Deny', exact: true});
			await expect(allow).toBeVisible();
			await expect.poll(atEnd).toBe(true);
			await allow.check();
			await page.keyboard.press('ArrowDown');
			await expect(deny).toBeFocused();
			await expect(deny).toHaveCSS('outline-width', '2px');
			await page.keyboard.press('Enter');
			await expect(permission).toHaveCount(0);
			await expect(turnEnded(page)).toBeVisible();
			await expectRuntimeProcess(page, '✓ ACP connected');
		}
	}
});

test('the mounted workbench takes the narrow canvas and returns to the same chat draft', async () => {
	page.setDefaultTimeout(5000);
	const fixtureErrors: string[] = [];
	page.on('pageerror', error => fixtureErrors.push(error.message));
	const result = await build({
		configFile: false,
		logLevel: 'silent',
		define: {'process.env.NODE_ENV': JSON.stringify('production')},
		resolve: {alias: {'@': path.resolve('source')}},
		build: {
			write: false,
			minify: false,
			lib: {
				entry: path.resolve('e2e/qa/shell-harness.ts'),
				name: 'shellFixture',
				formats: ['iife'],
			},
		},
	});
	const outputs = Array.isArray(result) ? result : [result];
	const code = outputs
		.flatMap(output => ('output' in output ? output.output : []))
		.filter(chunk => chunk.type === 'chunk')
		.map(chunk => chunk.code)
		.join('\n');
	await page.evaluate(code);
	await page.evaluate(() => {
		const state = window as unknown as {
			shellFixture: {mountShellFixture: typeof mountShellFixture};
			unmountShell: () => void;
		};
		state.unmountShell = state.shellFixture.mountShellFixture();
	});
	try {
		for (const theme of ['dark', 'light']) {
			await page.evaluate(theme => {
				document.documentElement.dataset.theme = theme;
			}, theme);
			expect(
				await page.getByRole('button', {name: 'open fixture panel'}).count(),
				fixtureErrors.join('\n'),
			).toBe(1);
			for (const width of [1240, 1135, 1134, 1020, 841, 840, 839]) {
				await page.setViewportSize({width, height: 900});
				const rail = page.getByRole('complementary', {name: 'project rail'});
				const handle = rail.getByRole('separator', {name: 'resize sidebar'});
				const initial = width < 1024 ? 71 : 260;
				await expect(rail).toHaveCSS('width', `${initial - 12}px`);
				if (initial === 260) {
					await expect(handle).toHaveAttribute(
						'aria-valuenow',
						String(initial),
					);
					await handle.press('ArrowRight');
					expect((await rail.boundingBox())?.width).toBe(initial + 16 - 12);
					await handle.press('Home');
					await handle.press('ArrowLeft');
					await expect(rail).toHaveCSS('width', '248px');
					await handle.press('Enter');
					expect((await rail.boundingBox())?.width).toBe(initial - 12);
				} else await expect(handle).toHaveCount(0);
				// A resize can change the panel layout without changing the rail width.
				const narrow = width <= 840 || width - initial - 5 < 860;
				await expect(page.locator('[data-fixture-narrow]')).toHaveAttribute(
					'data-fixture-narrow',
					String(narrow),
				);
				const typedDraft = `typed ${theme} ${width} draft`;
				await page
					.getByRole('textbox', {name: 'fixture draft'})
					.fill(typedDraft);
				const opener = page.getByRole('button', {name: 'open fixture panel'});
				await opener.focus();
				await page.keyboard.press('Enter');
				const panel = page.getByRole('complementary', {
					name: 'fixture workbench',
				});
				await expect(panel).toBeVisible();
				const chat = page.getByRole('main', {name: 'conversation workspace'});
				const draft = page.getByRole('textbox', {
					name: 'fixture draft',
					includeHidden: true,
				});
				await expect(draft).toHaveValue(typedDraft);
				if (narrow) {
					await expect(chat).toBeHidden();
					expect((await panel.boundingBox())?.width).toBe(width - initial - 5);
				} else {
					await expect(chat).toBeVisible();
					expect((await chat.boundingBox())?.width).toBeGreaterThanOrEqual(420);
					const panelBox = await panel.boundingBox();
					const headerBox = await page
						.locator('.shell-main-area[data-split="true"] > header')
						.boundingBox();
					if (!panelBox || !headerBox) throw new Error('Missing split header');
					expect(panelBox.y).toBe(headerBox.y);
					expect(panelBox.width).toBeGreaterThanOrEqual(440);
					expect(panelBox.y).toBe(0);
					expect(panelBox.height).toBe(900);
					expect(headerBox.x + headerBox.width).toBe(panelBox.x);
					const edge = page.getByRole('separator', {
						name: 'resize side panel',
					});
					const grip = await edge.boundingBox();
					if (!grip) throw new Error('Missing side panel handle');
					const x = grip.x + grip.width / 2;
					const y = grip.y + grip.height / 2;
					await page.mouse.move(x, y);
					await page.mouse.down();
					await expect(edge).toHaveAttribute('data-dragging');
					await expect(edge).not.toBeFocused();
					// The native browser view takes the release, so the drag only sees a buttonless move.
					await edge.dispatchEvent('pointermove', {
						buttons: 0,
						clientX: x,
						clientY: y,
					});
					await expect(edge).not.toHaveAttribute('data-dragging');
					await page.mouse.up();
				}
				const close = panel.getByRole('button', {
					name: narrow ? 'back to chat' : 'close panel',
					exact: true,
				});
				await close.focus();
				await expect(close).toHaveCSS('outline-width', '2px');
				await page.keyboard.press('Enter');
				await expect(panel).toHaveCount(0);
				await expect(opener).toBeFocused();
				await expect(chat).toBeVisible();
				await expect(draft).toHaveValue(typedDraft);
				expect(await visibleTextContrast(page, theme)).toEqual([]);
			}
		}
	} finally {
		await page.evaluate(() =>
			(window as unknown as {unmountShell(): void}).unmountShell(),
		);
	}
});

test('CHAT-02 removing a folder from the sidebar keeps the draft and allows restoring it', async () => {
	await page.setViewportSize({width: 1240, height: 900});
	await open(project('sidebar-folder'));
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	await message.fill('keep my draft');
	await page.getByRole('button', {name: 'Project actions'}).click();
	await page
		.getByRole('menuitem', {name: 'Remove from sidebar'})
		.click({timeout: 3000});
	await expect(
		page.locator('.project-switch-name').filter({hasText: 'sidebar-folder'}),
	).toHaveCount(0);
	await expect(message).toHaveValue('keep my draft');
	await page
		.getByRole('button', {name: 'Manage projects', exact: true})
		.click();
	await page
		.getByRole('button', {name: 'open sidebar-folder', exact: true})
		.click();
	await expect(page.locator('.project-switch')).toHaveText('sidebar-folder');
	await expect(message).toHaveValue('keep my draft');
});

test('English dictation edits the selection without sending and Escape discards a recording', async () => {
	test.skip(
		process.platform !== 'darwin',
		'Native speech recognition on macOS',
	);
	await open(project('dictation'));
	await app.evaluate(({ipcMain}) => {
		ipcMain.removeHandler('composer:dictation');
		let starts = 0;
		ipcMain.handle('composer:dictation', (event, {id, action}) => {
			if (action === 'start' && ++starts === 3)
				event.sender.send('composer:dictation-partial', {
					id,
					error: 'Microphone stopped.',
				});
			return {ok: true, value: action === 'finish' ? 'my' : null};
		});
	});
	const message = page.getByRole('textbox', {name: 'message', exact: true});
	await message.fill('Check this file');
	await message.evaluate((field: HTMLTextAreaElement) =>
		field.setSelectionRange(6, 10),
	);
	const mic = page.getByRole('button', {name: 'Dictate in English'});
	await mic.click();
	await expect(
		page.getByRole('button', {name: 'send', exact: true}),
	).toBeDisabled();
	await page.getByRole('button', {name: 'Insert dictated text'}).click();
	await expect(message).toHaveValue('Check my file');
	await expect(message).toBeFocused();
	await mic.click();
	await expect(
		page.getByRole('button', {name: 'Insert dictated text'}),
	).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(mic).toBeEnabled();
	await expect(message).toHaveValue('Check my file');
	await mic.click();
	await expect(
		page.getByText('Microphone stopped.', {exact: true}),
	).toBeVisible();
	await expect(mic).toBeEnabled();
	await expect(message).toHaveValue('Check my file');
	await page.getByRole('button', {name: 'Toggle workbench'}).click();
	await page.locator('.launch-actions').getByText('Side chat').click();
	const side = page.locator('.side-chat');
	await side.getByRole('button', {name: 'Dictate in English'}).click();
	await side.getByRole('button', {name: 'Insert dictated text'}).click();
	await expect(side.getByRole('textbox')).toHaveValue('my');
	// An unsent side chat asks for confirmation on the next project switch.
	await side.getByRole('textbox').fill('');
	await page.getByRole('button', {name: 'Toggle workbench'}).click();
	await expect(message).toHaveValue('Check my file');
	await expect(page.locator('.thread-open')).toHaveCount(0);
});

test('approved local plan runs separately from an unsent draft (DEC-58)', async () => {
	await open(project('local-tasks', 'files'));
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('keep draft');
	const btn = page.getByRole('button', {name: 'Tasks and activity'});
	await btn.click();
	const dialog = page.getByRole('dialog', {name: 'Tasks and activity'});
	await dialog.getByRole('textbox', {name: 'Task plan'}).fill('review fixture');
	await dialog.getByRole('button', {name: 'Review plan'}).click();
	await expect(page.locator('.thread-open')).toHaveCount(0);
	await dialog.getByRole('button', {name: 'Approve and run'}).click();
	await expect(dialog).toBeHidden();
	await btn.click();
	await expect(dialog.getByText(/Last run finished/)).toBeVisible();
	await dialog.getByRole('button', {name: 'Close tasks'}).click();
	await expect(input).toHaveValue('keep draft');
});

test('task controls use the workspace menus and require a date when scheduled', async () => {
	await open(project('task-menus', 'files'));
	await page.getByRole('button', {name: 'Tasks and activity'}).click();
	const dialog = page.getByRole('dialog', {name: 'Tasks and activity'});
	await expect(dialog.locator('select')).toHaveCount(0);
	await dialog
		.getByRole('textbox', {name: 'Task plan'})
		.fill('Check for regressions');
	const repeat = dialog.getByRole('combobox', {name: 'Repeat task'});
	await choose(repeat, '3600000');
	await expectValue(repeat, '3600000');
	const start = dialog.getByRole('combobox', {name: 'Start plan'});
	await choose(start, 'scheduled');
	const review = dialog.getByRole('button', {name: 'Review plan'});
	await expect(review).toBeDisabled();
	await dialog.getByLabel('Start time').fill('2035-12-20T11:00');
	await expect(review).toBeEnabled();
	await choose(start, 'now');
	await expect(dialog.getByLabel('Start time')).toHaveCount(0);
	await repeat.press('ArrowDown');
	await repeat.press('Escape');
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', {name: 'Close tasks'}).click();
});

test('UI-12 switching projects remembers each project built-in workbench tabs without carrying side chats across projects', async () => {
	const kite = project('kite');
	const tide = project('tide');
	writeFileSync(path.join(tide, 'README.md'), '# tide\n');
	writeFileSync(path.join(kite, 'README.md'), '# kite\n');
	await page.setViewportSize({width: 1280, height: 800});
	await open(kite);
	await open(tide);

	const switchProject = async (name: string) => {
		const row = page.locator('.project-navigation-row', {hasText: name});
		await row.hover();
		await row.locator('button.project-actions').click();
		await page
			.getByRole('menuitem', {name: 'Open project', exact: true})
			.click();
		await expect(
			page.locator('button.project-switch', {hasText: name}),
		).toBeVisible();
	};

	const tabIds = () =>
		page
			.locator('.workbench-tab[role="tab"]')
			.evaluateAll(elements => elements.map(element => element.id));

	await openWorkbenchTab(page, 'files');
	await openWorkbenchTab(page, 'review');
	await openWorkbenchTab(page, 'terminal');
	await page.getByRole('button', {name: 'New tab', exact: true}).click();
	await page.locator('.launch-actions').getByText('Side chat').click();
	await expect(page.locator('.side-chat')).toBeVisible();
	await page.getByRole('tab', {name: 'files', exact: true}).click();
	await expect
		.poll(tabIds)
		.toEqual([
			'workbench-tab-files',
			'workbench-tab-review',
			'workbench-tab-terminal',
			'workbench-tab-chat%3A1',
		]);

	await switchProject('kite');
	await expect.poll(tabIds).toEqual([]);
	await openWorkbenchTab(page, 'browser');
	await expect.poll(tabIds).toEqual(['workbench-tab-browser']);

	await switchProject('tide');
	await expect
		.poll(tabIds)
		.toEqual([
			'workbench-tab-files',
			'workbench-tab-review',
			'workbench-tab-terminal',
		]);
	await expect(
		page.getByRole('tab', {name: 'files', exact: true}),
	).toHaveAttribute('aria-selected', 'true');

	await switchProject('kite');
	await expect.poll(tabIds).toEqual(['workbench-tab-browser']);
	await expect(
		page.locator('.workbench-tab[id^="workbench-tab-browser"]').first(),
	).toHaveAttribute('aria-selected', 'true');
});
