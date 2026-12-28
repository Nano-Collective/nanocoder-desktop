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
import type {IpcResult, ProjectEvent, ThreadSnapshot} from '@/shared/ipc';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolder} from './qa/open-folder';
import {showDraftInRail} from './qa/rail-draft';
import {turnEnded} from './qa/turn-state';

let work: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-threads-')));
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
	copyFileSync('source/main/nanocoder/fixtures/fake-nanocoder.mjs', cli);
	await launchThreadApp();
	await app.evaluate(({dialog}, root) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [root],
		})) as typeof dialog.showOpenDialog;
	}, root);
});

async function launchThreadApp() {
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: path.join(work, 'nanocoder', 'dist', 'cli.js'),
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
}

test.afterEach(async () => {
	await app?.close();
	if (work) rmSync(work, {recursive: true, force: true});
});

test('connecting initialises Nanocoder without creating or resuming a session (CHAT-04)', async () => {
	const connected = await page.evaluate(() =>
		(window as unknown as {desktop: DesktopApi}).desktop.connectNanocoder(),
	);
	expect(connected.ok && connected.value.status).toBe('connected');
	if (!connected.ok || connected.value.status !== 'connected')
		throw new Error('Expected the fixture to connect');
	expect(Object.keys(connected.value).sort()).toEqual(['agent', 'status']);
	const diagnostics = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		if (!ui.ok || !ui.value.activeProjectId)
			throw new Error('Expected a selected project');
		return desktop.getDiagnostics({projectId: ui.value.activeProjectId});
	});
	expect(diagnostics.ok).toBe(true);
	if (!diagnostics.ok) throw new Error(diagnostics.error.code);
	expect(diagnostics.value.lines).toContain('{"method":"initialize"}');
	for (const method of ['session/new', 'session/resume', 'session/set_mode'])
		expect(diagnostics.value.lines).not.toContain(JSON.stringify({method}));
});

test('the first thread prompt persists its real session before mapped content and answers only its own permission (CHAT-04, CHAT-06)', async () => {
	const result = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const connected = await desktop.connectNanocoder();
		const ui = await desktop.getUiState({});
		if (!connected.ok || !ui.ok || !ui.value.activeProjectId)
			throw new Error('Expected a selected project');
		const projectId = ui.value.activeProjectId;
		const created = await desktop.createThread({projectId});
		if (!created.ok) return {created};
		const threadId = created.value.id;
		const events: ProjectEvent[] = [];
		const identities: Promise<IpcResult<ThreadSnapshot>>[] = [];
		const answers: Promise<IpcResult<null>>[] = [];
		const unsubscribe = desktop.onProjectEvent(event => {
			events.push(event);
			if (event.type !== 'turn' || event.threadId !== threadId) return;
			for (const item of event.events) {
				if (item.type === 'user')
					identities.push(desktop.getThreadSnapshot({projectId, threadId}));
				if (item.type === 'permission')
					answers.push(
						desktop.answerThreadPermission({
							projectId,
							threadId,
							requestId: item.request.id,
							optionId:
								item.request.options.find(
									option => option.kind === 'reject_once',
								)?.id ?? '',
						}),
					);
			}
		});
		try {
			const prompted = await desktop.promptThread({
				projectId,
				threadId,
				text: 'synthetic thread request',
			});
			return {
				created,
				prompted,
				events,
				identities: await Promise.all(identities),
				answers: await Promise.all(answers),
				diagnostics: await desktop.getDiagnostics({projectId}),
			};
		} finally {
			unsubscribe();
		}
	});
	expect(result.created.ok).toBe(true);
	if (!result.created.ok) throw new Error(result.created.error.code);
	const threadId = result.created.value.id;
	expect(result.created.value.nanocoderSessionId).toBeNull();
	expect(result.prompted).toEqual({ok: true, value: {stopReason: 'end_turn'}});
	expect(result.answers).toEqual([{ok: true, value: null}]);
	expect(result.identities).toHaveLength(1);
	for (const identity of result.identities ?? []) {
		expect(identity.ok && identity.value.thread.nanocoderSessionId).toMatch(
			/^fake-session-[a-f0-9]{12}-[a-f0-9-]{36}$/,
		);
	}
	const turns = result.events?.filter(event => event.type === 'turn') ?? [];
	expect(turns.length).toBeGreaterThan(0);
	expect(turns.every(event => event.threadId === threadId)).toBe(true);
	expect(turns.map(event => event.sequence)).toEqual(
		turns.map((_, index) => index + 1),
	);
	expect(result.diagnostics?.ok).toBe(true);
	if (result.diagnostics?.ok) {
		const methods = result.diagnostics.value.lines.filter(line =>
			line.startsWith('{"method":'),
		);
		expect(methods.indexOf('{"method":"session/new"}')).toBeLessThan(
			methods.indexOf('{"method":"session/set_mode"}'),
		);
		expect(methods.indexOf('{"method":"session/set_mode"}')).toBeLessThan(
			methods.indexOf('{"method":"session/prompt"}'),
		);
	}
});

const undoChord = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';

async function openThreadActions(action: string) {
	await page.getByRole('button', {name: 'thread actions', exact: true}).click();
	await page
		.getByRole('dialog', {name: 'thread actions', exact: true})
		.getByRole('button', {name: action, exact: true})
		.click();
}

async function openUndoFixture() {
	await openProjectFolder(page);
	const selected = await showDraftInRail(page);
	const id = await selected.getAttribute('data-thread-id');
	if (!id) throw new Error('Missing fixture thread');
	return page.locator(`.thread-row[data-thread-id="${id}"]`);
}

test('CHAT-03 the row menu manages the clicked thread without switching chats', async () => {
	const first = await openUndoFixture();
	await page.getByRole('button', {name: 'new thread', exact: true}).click();
	await expect(first).toHaveAttribute('data-selected', 'false');
	const second = await showDraftInRail(page, 'second draft');
	await expect(page.locator('.shell-identity .shell-menu-button')).toBeHidden();
	const menu = page.getByRole('dialog', {name: 'thread actions', exact: true});
	const actions = first.locator('.thread-more');
	await first.hover();
	await actions.click();
	await expect(menu.getByText('Pin thread', {exact: true})).toBeVisible();
	await expect(menu.getByText('rename…', {exact: true})).toBeVisible();
	const labels = await menu.getByRole('button').allTextContents();
	await page.keyboard.press('Escape');
	await expect(actions).toBeFocused();
	await first.locator('.thread-open').click({button: 'right'});
	await expect(menu.getByRole('button')).toHaveText(labels);
	await menu.getByText('rename…', {exact: true}).click();
	const title = page.getByRole('textbox', {name: 'thread title'});
	await expect(title).toHaveValue('draft fixture');
	await title.fill('renamed in place');
	await page.getByRole('button', {name: 'save title'}).click();
	await expect(first.locator('.thread-title')).toHaveText('renamed in place');
	await expect(second.locator('.thread-title')).toHaveText('second draft');
	await expect(first.locator('.thread-open')).toBeFocused();
});

test('CHAT-03 the Sessions rule previews without moving, then settles on return with Undo', async () => {
	writeFileSync(
		path.join(work, 'project', '.fake-nanocoder'),
		'reported-usage',
	);
	await openProjectFolder(page);
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('Review cache invalidation');
	await input.press('Enter');
	await expect(turnEnded(page)).toBeVisible();
	const row = page
		.locator('.thread-row')
		.filter({hasText: 'Review cache invalidation'});
	await expect(row).toHaveAttribute('data-selected', 'true');
	await expect(row.locator('.thread-indicator')).toHaveAttribute(
		'data-indicator',
		'completed',
	);
	await button('Sidebar view: Projects').click();
	await button('Threads').click();
	await expect(row).toHaveAttribute('data-selected', 'true');
	await expect(row.locator('.thread-indicator')).toHaveAttribute(
		'data-indicator',
		'completed',
	);
	await button('new thread').click();
	await expect(row).toHaveAttribute('data-selected', 'false');
	await page.clock.setFixedTime(new Date(Date.now() + 8 * 86_400_000));
	const focus = () =>
		page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await focus();
	await button('settings').click();
	await page.getByRole('tab', {name: 'sessions'}).click();
	const rule = page.getByRole('checkbox', {
		name: 'Auto-settle inactive threads',
	});
	await expect(rule).not.toBeChecked();
	await rule.check();
	await expect(page.getByText('1 thread would move to Settled')).toBeVisible();
	await button('14 days').click();
	await expect(page.getByText('No threads match this rule.')).toBeVisible();
	await button('7 days').click();
	await button('Save rule').click();
	await expect(button('Settle 1 thread now')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(row).toBeVisible();
	await focus();
	await expect(row).toHaveCount(0);
	await page.getByRole('button', {name: 'Settled 1'}).click();
	await expect(row).toBeVisible();
	await button('Undo').click();
	await focus();
	await expect(page.getByRole('button', {name: 'Settled 1'})).toHaveCount(0);
	await expect(row).toBeVisible();
});

test('CHAT-03 search and compose respect the filter while the open chat and draft stay intact', async () => {
	writeFileSync(
		path.join(work, 'project', '.fake-nanocoder'),
		'reported-usage',
	);
	await openProjectFolder(page);
	const button = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	const chord = process.platform === 'darwin' ? 'Meta' : 'Control';
	const filter = async (project: string, status = '') => {
		await button('Filter by project or status').click();
		const menu = page.getByRole('dialog', {
			name: 'Filter by project or status',
		});
		await menu.getByRole('button', {name: 'Project', exact: true}).click();
		await menu.getByRole('button', {name: project, exact: true}).click();
		const state = menu.locator(`button[data-status="${status}"]`);
		await state.click();
		await expect(state).toHaveAttribute('aria-pressed', 'true');
		await menu.getByRole('button', {name: 'Done'}).click();
	};
	await input.fill('Compare layouts');
	await input.press('Enter');
	await expect(turnEnded(page)).toBeVisible();
	await filter('Standalone');
	await expect(page.locator('button.project-switch')).toHaveCount(0);
	await expect(turnEnded(page)).toBeVisible();
	await page.keyboard.press(`${chord}+k`);
	const query = page.getByRole('combobox', {name: 'find a thread or action'});
	await query.fill('Compare layouts');
	await expect(page.getByRole('option', {name: /Compare layouts/})).toHaveCount(
		0,
	);
	await page.keyboard.press('Escape');
	await page.keyboard.press(`${chord}+n`);
	await expect(page.locator('.shell-breadcrumb')).toHaveText('standalone');
	await expect(input).toBeEnabled();
	await input.fill('unsent fixture');
	await filter('Standalone', 'draft');
	const draft = page.locator('.thread-row').filter({hasText: 'Draft'});
	await expect(draft).toHaveCount(1);
	await expect(draft).not.toContainText('unsent fixture');
	await filter('project');
	await button('Collapse project chats').click();
	await expect(button('Clear filters')).toBeVisible();
	await button('Expand project chats').click();
	await button('new thread').click();
	await expect(page.locator('button.project-switch')).toHaveText('project');
	await expect(input).toHaveValue('');
	await button('Clear filters').click();
	await draft.locator('.thread-open').click();
	await expect(input).toHaveValue('unsent fixture');
	await input.fill('');
	await button('Sidebar view: Projects').click();
	await button('Threads').click();
	await page.reload();
	await expect(button('Sidebar view: Threads')).toBeVisible();
});

test('#66 archive Undo by shortcut restores and selects the same thread', async () => {
	const row = await openUndoFixture();
	const title = await row.locator('.thread-title').innerText();
	await openThreadActions('archive thread…');
	const confirmation = page.getByRole('dialog', {
		name: 'archive thread',
		exact: true,
	});
	await confirmation
		.getByRole('button', {name: 'archive thread', exact: true})
		.click();
	await expect(confirmation).toHaveCount(0);
	const undo = page.getByRole('button', {
		name: `undo: thread archived · ${title}`,
		exact: true,
	});
	await expect(undo).toBeVisible();
	await expect(undo).not.toBeFocused();
	await page.keyboard.press(undoChord);
	await expect(undo).toHaveCount(0);
	await expect(row).toHaveAttribute('data-selected', 'true');
	await expect(row).toBeVisible();
});

test('Sessions searches archived chats and restores a chat with Undo in its original project', async () => {
	const row = await openUndoFixture();
	const title = await row.locator('.thread-title').innerText();
	await openThreadActions('archive thread…');
	await page
		.getByRole('dialog', {name: 'archive thread', exact: true})
		.getByRole('button', {name: 'archive thread', exact: true})
		.click();
	await expect(row).toHaveCount(0);
	await page.getByRole('button', {name: 'settings', exact: true}).click();
	await page.getByRole('tab', {name: 'sessions'}).click();
	const archive = page.getByRole('region', {name: 'Archived chats'});
	const search = archive.getByRole('searchbox', {
		name: 'Search archived chats',
	});
	const restore = archive.getByRole('button', {name: `Restore ${title}`});
	await expect(restore).toBeVisible();
	await search.fill('not a match');
	await expect(restore).toHaveCount(0);
	await search.press('Escape');
	await expect(search).toHaveValue('');
	const project = archive.getByRole('combobox', {
		name: 'Filter archived chats by project',
	});
	await project.click();
	await page.getByRole('option', {name: 'Standalone', exact: true}).click();
	await expect(restore).toHaveCount(0);
	await project.click();
	await page.getByRole('option', {name: 'project', exact: true}).click();
	await restore.click();
	await expect(restore).toHaveCount(0);
	await page
		.getByRole('button', {
			name: `undo: thread unarchived · ${title}`,
			exact: true,
		})
		.click();
	await expect(restore).toBeVisible();
	await restore.click();
	await expect(restore).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(row).toBeVisible();
});

test('restoring a background chat keeps the active workspace and its draft', async () => {
	const row = await openUndoFixture();
	const title = await row.locator('.thread-title').innerText();
	await openThreadActions('archive thread…');
	await page
		.getByRole('dialog', {name: 'archive thread', exact: true})
		.getByRole('button', {name: 'archive thread', exact: true})
		.click();
	await expect(row).toHaveCount(0);
	await page.getByRole('button', {name: 'New thread in Standalone'}).click();
	await expect(page.locator('.shell-breadcrumb')).toHaveText('standalone');
	const input = page.getByRole('textbox', {name: 'message', exact: true});
	await input.fill('stay in Standalone');
	await page.getByRole('button', {name: 'settings', exact: true}).click();
	await page.getByRole('tab', {name: 'sessions'}).click();
	const archive = page.getByRole('region', {name: 'Archived chats'});
	await archive.getByRole('button', {name: `Restore ${title}`}).click();
	await expect(
		archive.getByRole('status').filter({hasText: 'Restored to project'}),
	).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(row).toBeVisible();
	await expect(page.locator('.shell-breadcrumb')).toHaveText('standalone');
	await expect(input).toHaveValue('stay in Standalone');
});

test('#66 remove hides immediately, restores the same row, then expires on a later removal', async () => {
	const row = await openUndoFixture();
	const title = await row.locator('.thread-title').innerText();
	const remove = async () => {
		await openThreadActions('remove from desktop…');
		const confirmation = page.getByRole('dialog', {
			name: 'remove from desktop',
			exact: true,
		});
		await confirmation
			.getByRole('button', {name: 'remove from desktop', exact: true})
			.click();
		await expect(confirmation).toHaveCount(0);
		await expect(row).toHaveCount(0);
	};
	const undo = page.getByRole('button', {
		name: `undo: thread removed from desktop · ${title}`,
		exact: true,
	});
	await remove();
	await undo.click();
	await expect(row).toBeVisible();
	await row.getByRole('button').first().click();
	await expect(row).toHaveAttribute('data-selected', 'true');
	await remove();
	await expect(undo).toBeVisible();
	await expect(undo).toHaveCount(0, {timeout: 8000});
	await page.keyboard.press(undoChord);
	await expect(row).toHaveCount(0);
});

test('#66 permanent history deletion still requires native consent and offers no Undo', async () => {
	writeFileSync(
		path.join(work, 'project', '.fake-nanocoder'),
		'reported-usage',
	);
	const row = await openUndoFixture();
	await page
		.getByRole('textbox', {name: 'message', exact: true})
		.fill('fixture history');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();
	await app.evaluate(({dialog}) => {
		let calls = 0;
		dialog.showMessageBox = (async () => {
			calls++;
			return {response: calls === 1 ? 1 : 0, checkboxChecked: false};
		}) as typeof dialog.showMessageBox;
	});
	await openThreadActions('delete Nanocoder history…');
	await expect(row).toBeVisible();
	await openThreadActions('delete Nanocoder history…');
	await expect(row).toHaveCount(0);
	await expect(
		page.getByRole('button', {name: /^undo: (?!thread renamed)/i}),
	).toHaveCount(0);
});
