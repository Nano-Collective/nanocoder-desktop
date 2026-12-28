import {execFileSync} from 'node:child_process';
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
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
import {choose} from './qa/dropdown';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolder} from './qa/open-folder';
import {openWorkbenchTab} from './qa/workbench';

const root = path.resolve(import.meta.dirname, '..');
let work: string;
let project: string;
let profile: string;
let app: ElectronApplication;
let page: Page;

const git = (...args: string[]) =>
	execFileSync('git', ['-c', 'core.hooksPath=', ...args], {
		cwd: project,
		encoding: 'utf8',
		env: {
			...process.env,
			GIT_AUTHOR_NAME: 'Test',
			GIT_AUTHOR_EMAIL: 'test@example.com',
			GIT_COMMITTER_NAME: 'Test',
			GIT_COMMITTER_EMAIL: 'test@example.com',
		},
	});

const put = (name: string, content: string | Buffer) => {
	mkdirSync(path.dirname(path.join(project, name)), {recursive: true});
	writeFileSync(path.join(project, name), content);
};

async function start(
	options: {
		source?: string;
		repository?: boolean;
		fake?: 'files' | 'files-timeline' | 'permission';
	} = {},
) {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-files-')));
	project = path.join(work, 'project');
	profile = path.join(work, 'profile');
	const fakeCli = path.join(work, 'nanocoder/dist/cli.js');
	mkdirSync(path.dirname(fakeCli), {recursive: true});
	mkdirSync(project);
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
		path.join(root, 'source/main/nanocoder/fixtures/fake-nanocoder.mjs'),
		fakeCli,
	);
	put('.fake-nanocoder', options.fake ?? 'files');
	put('.gitignore', 'build/\n');
	put('README.md', '# demo\n');
	put('src/a.ts', options.source ?? 'export const a = 1;\n');
	put('src/lib/b.ts', 'export const b = 2;\n');
	put('build/out.js', 'ignored\n');
	put('data/blob.bin', Buffer.from([0, 1, 2, 3]));
	put('data/latin1.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
	if (options.repository !== false) {
		git('-c', 'init.defaultBranch=main', 'init', '-q');
		git('config', 'core.autocrlf', 'false');
		// The agent's marker file is test scaffolding, not a change to review.
		mkdirSync(path.join(project, '.git/info'), {recursive: true});
		writeFileSync(path.join(project, '.git/info/exclude'), '.fake-nanocoder\n');
		git('add', '-A');
		git('commit', '-q', '-m', 'initial');
	}
	app = await electron.launch({
		cwd: root,
		args: [root, `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {
			cliPath: fakeCli,
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
	await page.setViewportSize({width: 1240, height: 900});
	await app.evaluate(({dialog, shell}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
		dialog.showMessageBox = (async () => ({
			response: 0,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
		const state = globalThis as unknown as {
			opened: string[];
			revealed: string[];
		};
		state.opened = [];
		state.revealed = [];
		shell.openPath = async file => {
			state.opened.push(file);
			return '';
		};
		shell.showItemInFolder = file => {
			state.revealed.push(file);
		};
	}, project);
	await openProjectFolder(page, project);
}

test.afterEach(async () => {
	try {
		await app?.close();
	} finally {
		rmSync(work, {recursive: true, force: true});
	}
});

const changeFilter = () => page.getByRole('combobox', {name: 'filter changes'});
const tree = () => page.getByRole('tree', {name: 'project files'});
const item = (name: string | RegExp) => tree().getByRole('treeitem', {name});
const composer = () =>
	page.getByRole('textbox', {name: 'message', exact: true});
const chips = () =>
	page.getByRole('list', {name: 'attached to your next message'});

async function openFiles() {
	await openWorkbenchTab(page, 'files');
	await expect(tree()).toBeVisible();
}

async function send(text: string) {
	await composer().fill(text);
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(
		page
			.getByRole('list', {name: 'conversation'})
			.getByText('files fixture done'),
	).toBeVisible();
}

async function projectId(): Promise<string> {
	return page.evaluate(async () => {
		const result = await (
			window as unknown as {desktop: DesktopApi}
		).desktop.listProjects({});
		if (!result.ok) throw new Error('no projects');
		return result.value[0].id;
	});
}

test('SP-07 FILE-01 FILE-02 the tree lists one folder at a time and never shows .git', async () => {
	await start();
	await openFiles();
	await expect(item('src')).toBeVisible();
	await expect(item('README.md')).toBeVisible();
	await expect(item('src').locator('.file-type')).toHaveAttribute(
		'data-kind',
		'folder',
	);
	await expect(item('README.md').locator('.file-type')).toHaveAttribute(
		'data-label',
		'MD',
	);
	await expect(
		tree().getByRole('treeitem', {name: '.git', exact: true}),
	).toHaveCount(0);
	await expect(item('.gitignore')).toBeVisible();
	// Nothing inside a closed folder has been listed yet.
	await expect(item('a.ts')).toHaveCount(0);
	await item('src').click();
	await expect(item('a.ts')).toBeVisible();
	await expect(item('lib')).toBeVisible();
	await expect(item('b.ts')).toHaveCount(0);
	await expect(item('src')).toHaveAttribute('aria-expanded', 'true');
	await expect(item('a.ts')).toHaveAttribute('aria-level', '2');
	await expect(item('src').locator('.file-type')).toHaveAttribute(
		'data-kind',
		'open',
	);
	await expect(item('a.ts').locator('.file-type')).toHaveAttribute(
		'data-label',
		'TS',
	);
	await expect(item('src')).toHaveAttribute('aria-level', '1');
	// Folders come before files, and Git's ignored folders are marked.
	const names = await tree().getByRole('treeitem').allInnerTexts();
	expect(
		names
			.slice(0, 3)
			.map(name => name.replace(/[▸▾·]|\s/gu, '').replace(/,.*/u, '')),
	).toEqual(['build', 'data', 'src']);
	await expect(item(/build/)).toContainText('ignored by Git');
});

test('SP-07 FILE-04 a text file previews with highlighting, and binary and non-UTF-8 files give metadata only', async () => {
	await start();
	await openFiles();
	await item('src').click();
	await item('a.ts').click();
	const preview = page.getByRole('region', {name: 'preview of a.ts'});
	await expect(preview).toBeVisible();
	await expect(preview.locator('.cm-content')).toContainText(
		'export const a = 1;',
	);
	// Plain text would pass the check above; a keyword token with its own colour proves highlighting.
	const keyword = preview.locator('.cm-line span', {hasText: /^export$/});
	await expect(keyword.first()).toBeVisible();
	const colours = await keyword.first().evaluate(element => ({
		token: getComputedStyle(element).color,
		line: getComputedStyle(element.closest('.cm-line') as Element).color,
	}));
	expect(colours.token).not.toBe(colours.line);
	await expect(
		preview.getByRole('textbox', {name: 'contents of src/a.ts'}),
	).toHaveAttribute('aria-readonly', 'false');
	// The editor stays inside a shadow root, so the page keeps its strict stylesheet policy.
	await expect(preview.locator('.code-view-host')).toBeVisible();
	expect(
		await page.evaluate(() => document.head.querySelectorAll('style').length),
	).toBe(0);
	await item('data').click();
	await item('blob.bin').click();
	await expect(page.getByText('not previewed: binary file')).toBeVisible();
	await item('latin1.txt').click();
	await expect(
		page.getByText('not previewed: unsupported text encoding'),
	).toBeVisible();
	await expect(page.getByText(/Latin-1/)).toBeVisible();
	await expect(page.locator('.cm-content')).toHaveCount(0);
});

test('FILE-13 declining a same-project reopen after an ACP stop preserves unsaved edits and side-chat drafts', async () => {
	await start();
	await openFiles();
	await item('README.md').click();
	const preview = page.getByRole('region', {name: 'preview of README.md'});
	const editor = preview.locator('.cm-content');
	await expect(editor).toBeVisible();
	await editor.click();
	await editor.press('End');
	await page.keyboard.type('unsaved reopen edit');
	await expect(page.getByRole('button', {name: 'save file'})).toBeVisible();

	await page.evaluate(() => {
		const state = window as unknown as {
			confirmPrompts: string[];
			confirmAnswer: boolean;
		};
		state.confirmPrompts = [];
		state.confirmAnswer = false;
		window.confirm = (message?: string) => {
			state.confirmPrompts.push(String(message ?? ''));
			return state.confirmAnswer;
		};
	});
	const prompts = () =>
		page.evaluate(
			() => (window as unknown as {confirmPrompts: string[]}).confirmPrompts,
		);

	await app.evaluate(({dialog}, folder) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [folder],
		})) as typeof dialog.showOpenDialog;
	}, project);

	const addFolder = page.getByRole('button', {
		name: 'Add a project folder',
		exact: true,
	});
	// While the active project is already ready, re-selecting it is a no-op with no prompt.
	await addFolder.click();
	await expect(
		page.getByRole('status', {name: 'project trust feedback'}),
	).toContainText('project ready: project');
	expect(await prompts()).toEqual([]);
	await expect(editor).toContainText('unsaved reopen edit');

	// Stop the active project's ACP process so reopening triggers a trust-clearing probe.
	const projectId = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const listed = await desktop.listProjects({});
		if (!listed.ok || !listed.value[0])
			throw new Error('expected active project');
		await desktop.stopProject({projectId: listed.value[0].id});
		return listed.value[0].id;
	});
	await expect(
		page.getByRole('button', {name: 'Reconnect', exact: true}),
	).toBeVisible();

	// Declining the same-project reopen keeps trust intact and preserves the unsaved file edit.
	await addFolder.click();
	await expect.poll(async () => (await prompts()).length).toBe(1);
	expect((await prompts())[0]).toContain('README.md');
	await expect(editor).toContainText('unsaved reopen edit');
	const afterEditRefusal = await page.evaluate(async id => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const listed = await desktop.listProjects({});
		return listed.ok
			? listed.value.find(item => item.id === id)?.trusted
			: null;
	}, projectId);
	expect(afterEditRefusal).toBe(true);

	// Save the file, open a side chat with an unsent draft, and verify declining the same-project reopen protects it too.
	await page.getByRole('button', {name: 'save file'}).click();
	await expect(page.getByRole('button', {name: 'save file'})).toHaveCount(0);
	await page.getByRole('button', {name: 'New tab', exact: true}).click();
	await page.locator('.launch-actions').getByText('Side chat').click();
	const sideInput = page
		.locator('.side-chat')
		.getByRole('textbox', {name: 'Side chat message'});
	await sideInput.fill('unsent side reopen draft');

	await addFolder.click();
	await expect.poll(async () => (await prompts()).length).toBe(2);
	expect((await prompts())[1]).toContain('Side chat 1');
	await expect(sideInput).toHaveValue('unsent side reopen draft');
});

test('SEC-03 FILE-10 a link that leaves the project is listed as outside and cannot be opened or previewed', async () => {
	await start();
	const outside = path.join(work, 'outside');
	mkdirSync(outside);
	writeFileSync(path.join(outside, 'secret.txt'), 'top secret');
	try {
		symlinkSync(outside, path.join(project, 'escape'), 'junction');
		symlinkSync(
			path.join(outside, 'secret.txt'),
			path.join(project, 'secret-link.txt'),
			'file',
		);
	} catch {
		test.skip(true, 'this account cannot create links');
	}
	await openFiles();
	await expect(item(/^escape/)).toContainText('outside project');
	await item(/^escape/).click();
	await item(/secret-link\.txt/).click();
	await expect(page.getByText('top secret')).toHaveCount(0);
	await expect(item(/^escape/)).not.toHaveAttribute('aria-expanded', 'true');
	// The same refusals hold when the bridge is called directly.
	const id = await projectId();
	const results = await page.evaluate(async id => {
		const files = (window as unknown as {desktop: DesktopApi}).desktop.files;
		return {
			list: await files.list({projectId: id, path: 'escape'}),
			preview: await files.preview({projectId: id, path: 'secret-link.txt'}),
			parent: await files.list({projectId: id, path: '..'}),
			absolute: await files.preview({projectId: id, path: '/etc/passwd'}),
			git: await files.list({projectId: id, path: '.git'}),
		};
	}, id);
	expect(results.list).toMatchObject({
		ok: false,
		error: {code: 'OUTSIDE_ROOT'},
	});
	expect(results.preview).toMatchObject({
		ok: true,
		value: {kind: 'metadata', reason: 'outside-project'},
	});
	expect(results.parent).toMatchObject({
		ok: false,
		error: {code: 'VALIDATION'},
	});
	expect(results.absolute).toMatchObject({
		ok: false,
		error: {code: 'VALIDATION'},
	});
	expect(results.git).toMatchObject({ok: false, error: {code: 'DENIED'}});
	expect(JSON.stringify(results)).not.toContain('top secret');
});

test('FILE-06 SEC-05 program warning stays in its originating view and can be dismissed', async () => {
	await start();
	put('example.jar', 'example');
	await openFiles();
	await item('example.jar').click();
	await page.getByLabel('file details for example.jar', {exact: true}).click();
	const open = page.getByRole('button', {name: 'open in editor'});
	const warning = page.getByText(/This file could run as a program/);
	await open.click();
	await expect(warning).toBeVisible();
	await page.getByRole('button', {name: 'New tab', exact: true}).click();
	await expect(warning).toBeHidden();
	await openWorkbenchTab(page, 'files');
	await expect(warning).toBeHidden();
	await open.click();
	await page.getByRole('button', {name: 'Dismiss file message'}).click();
	await expect(warning).toBeHidden();
	expect(
		await app.evaluate(
			() => (globalThis as unknown as {opened: string[]}).opened,
		),
	).toEqual([]);
});

test('SP-09 FILE-08 CHAT-16 an attached file reaches Nanocoder through the checked read and is forgotten after the send', async () => {
	await start();
	await openFiles();
	await item('src').click();
	await item('a.ts').click();
	await page
		.getByRole('group', {name: 'file actions'})
		.getByRole('button', {name: 'attach to chat'})
		.click();
	// The same file is not attached twice.
	await item('a.ts').focus();
	await page.keyboard.press('Shift+Enter');
	await expect(chips().getByText('src/a.ts')).toBeVisible();
	await expect(chips().getByRole('listitem')).toHaveCount(1);
	await send('please look at this file');
	await expect(
		page.getByText('read src/a.ts: export const a = 1;'),
	).toBeVisible();
	const sent = page.getByRole('list', {name: 'Attachments', exact: true});
	await expect(sent.getByRole('listitem')).toHaveCount(1);
	await expect(sent.getByText('a.ts', {exact: true})).toBeVisible();
	await expect(sent.getByText('Code', {exact: true})).toBeVisible();
	await expect(chips()).toHaveCount(0);
	// Attached context is not stored with the thread.
	const stored = readdirSync(profile)
		.filter(name => name.startsWith('desktop.sqlite'))
		.map(name => readFileSync(path.join(profile, name)).toString('latin1'))
		.join('');
	expect(stored).not.toContain('export const a = 1;');
});

test('SP-08 GIT-02 GIT-03 the review lists the real work tree, including changes made outside the agent', async () => {
	await start();
	writeFileSync(
		path.join(project, 'README.md'),
		'# demo\nedited by the user\n',
	);
	put('notes.txt', 'untracked\n');
	put('src/lib/b.ts', 'export const b = 22;\n');
	git('add', 'src/lib/b.ts');
	await openWorkbenchTab(page, 'review');
	const list = page.getByRole('list', {name: 'changed files'});
	await expect(list.getByRole('button', {name: /README\.md/})).toContainText(
		'unstaged modified',
	);
	await expect(list.getByRole('button', {name: /notes\.txt/})).toContainText(
		'untracked',
	);
	await expect(list.getByRole('button', {name: /b\.ts/})).toContainText(
		'staged modified',
	);
	await choose(changeFilter(), 'staged');
	await expect(list.getByRole('listitem')).toHaveCount(1);
	await choose(changeFilter(), 'unstaged');
	await expect(list.getByRole('listitem')).toHaveCount(2);
	await choose(changeFilter(), 'all');
	await list.getByRole('button', {name: /README\.md/}).click();
	await expect(page.getByText('edited by the user')).toBeVisible();
	const shortcuts = page.getByRole('button', {name: 'diff shortcuts'});
	const guide = page.getByText(/click and shift-click select/);
	await expect(guide).toBeHidden();
	await shortcuts.press('Enter');
	await expect(guide).toBeVisible();
	await shortcuts.press('Space');
	await expect(guide).toBeHidden();
	await expect(page.getByText(/^Review unavailable/)).toHaveCount(0);
	const source = page.getByText('review source', {exact: true});
	await expect(page.getByText(/Git 2\./)).toBeHidden();
	await source.press('Enter');
	await expect(page.getByText(/Git 2\./)).toBeVisible();
	await source.press('Space');
	await expect(page.getByText(/Git 2\./)).toBeHidden();
});

test('Thread details toggles Changes separately from its file list and preserves the draft', async () => {
	await start();
	await send('please edit src/a.ts now');
	await composer().fill('keep this draft');
	await openFiles();
	const details = page.getByRole('button', {
		name: 'Thread details',
		exact: true,
	});
	const changes = page.getByRole('tab', {name: 'Changes', exact: true});
	await details.click();
	const dialog = page.getByRole('dialog', {name: 'Thread details'});
	await dialog.getByRole('button', {name: 'Changed files'}).click();
	await expect(dialog.getByText('src/a.ts', {exact: true})).toBeVisible();
	await dialog.getByRole('button', {name: 'Show changes'}).click();
	await expect(dialog).toBeHidden();
	await expect(changes).toHaveAttribute('aria-selected', 'true');
	await expect(changes).toBeFocused();
	await details.click();
	await dialog.getByRole('button', {name: 'Hide changes'}).click();
	await expect(page.locator('.shell-workbench')).toBeHidden();
	await expect(composer()).toHaveValue('keep this draft');
});

test('SP-08 GIT-05 GIT-04 after a turn the files its tools edited are labelled, with the real diff', async () => {
	await start();
	writeFileSync(path.join(project, 'README.md'), '# demo\nuser edit\n');
	await openWorkbenchTab(page, 'review');
	await send('please edit src/a.ts now');
	const list = page.getByRole('list', {name: 'changed files'});
	await expect(list.getByRole('button', {name: /src\/a\.ts/})).toContainText(
		'touched in the last turn',
	);
	// The user's own edit is shown too, but is not claimed by the agent.
	await expect(
		list.getByRole('button', {name: /README\.md/}),
	).not.toContainText('touched');
	await choose(changeFilter(), 'touched');
	await expect(list.getByRole('listitem')).toHaveCount(1);
	await list.getByRole('button', {name: /src\/a\.ts/}).click();
	const lines = page.getByRole('listbox', {
		name: /unstaged changes in src\/a\.ts/,
	});
	await expect(
		lines.getByRole('option', {name: /added line 2: agent edit/}),
	).toBeVisible();
	await page.getByText('review source', {exact: true}).click();
	await expect(page.getByText(/the last turn edited 1 file/)).toBeVisible();
});

test('SP-09 GIT-07 CHAT-16 a comment on selected diff lines reaches only the next prompt and is never stored', async () => {
	await start();
	await send('please edit src/a.ts now');
	await openWorkbenchTab(page, 'files');
	await item('README.md').focus();
	await page.keyboard.press('Shift+Enter');
	await openWorkbenchTab(page, 'review');
	await page
		.getByRole('list', {name: 'changed files'})
		.getByRole('button', {name: /src\/a\.ts/})
		.click();
	const lines = page.getByRole('listbox', {name: /changes in src\/a\.ts/});
	await lines.getByRole('option', {name: /unchanged line 1/}).click();
	await lines
		.getByRole('option', {name: /added line 2: agent edit/})
		.click({modifiers: ['Shift']});
	const form = page.getByRole('form', {name: 'review comment'});
	await expect(form.getByText(/lines 1 to 2/)).toBeVisible();
	const secret = 'unique-review-comment-7f3a';
	await form.getByRole('textbox').fill(`${secret}: why this change?`);
	const add = form.getByRole('button', {name: 'add to next message'});
	await expect(page.locator('.overlay-toast')).toHaveCount(0);
	await add.click();
	await page.getByRole('button', {name: 'close diff'}).click();
	await expect(chips().getByText('README.md')).toBeVisible();
	await expect(chips().getByText('src/a.ts:1-2 (comment)')).toBeVisible();
	await composer().fill('please address the comment');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(
		page.getByText(
			new RegExp(
				`comment received: Review comment on src/a\\.ts, lines 1-2 \\(unstaged changes\\)`,
			),
		),
	).toBeVisible();
	await expect(page.getByText(/\+agent edit/).first()).toBeVisible();
	await expect(chips()).toHaveCount(0);
	await app.close();
	const stored = readdirSync(profile)
		.filter(name => name.startsWith('desktop.sqlite'))
		.map(name => readFileSync(path.join(profile, name)).toString('latin1'))
		.join('');
	expect(stored).not.toContain(secret);
});

test('GIT-14 the page can only read from Git, so no destructive action is reachable', async () => {
	await start();
	await openWorkbenchTab(page, 'review');
	// The proof: the review namespace is the page's only route to Git, and it
	// has three read methods. Main refuses every other Git subcommand as well
	// (source/main/git/run.spec.ts), so a new write method would fail both.
	const keys = await page.evaluate(() =>
		Object.keys(
			(window as unknown as {desktop: {review: object}}).desktop.review,
		),
	);
	expect(keys.sort()).toEqual(['agentDiff', 'diff', 'status']);
	// A smoke check only, not proof: no control is labelled with an obvious write verb.
	const labels = (await page.getByRole('button').allInnerTexts())
		.join('\n')
		.toLowerCase();
	for (const word of [
		'stage',
		'discard',
		'commit',
		'reset',
		'checkout',
		'stash',
		'push',
	])
		expect(labels, word).not.toMatch(new RegExp(`(^|\\n)${word}\\b`));
});

test('FILE-03 editor copies paths, wraps lines and saves without losing edits', async () => {
	await start();
	await app.evaluate(({clipboard}) => {
		clipboard.writeText = async text => {
			Reflect.set(globalThis, 'fixtureClipboard', text);
		};
	});
	const copied = () =>
		app.evaluate(() => Reflect.get(globalThis, 'fixtureClipboard'));
	await openFiles();
	await item('src').click();
	const action = (name: string) =>
		page.getByRole('button', {name, exact: true});
	const copy = (name: string) =>
		page.getByRole('menuitem', {name, exact: true}).click();
	await item('a.ts').click({button: 'right'});
	await copy('Copy full path');
	await expect.poll(copied).toBe(path.join(project, 'src', 'a.ts'));
	await expect(page.locator('.file-preview')).toHaveCount(0);
	await item('a.ts').click();
	const details = page.locator('.file-preview-info summary');
	await details.click({button: 'right'});
	await copy('Copy relative path');
	await expect.poll(copied).toBe('src/a.ts');
	await details.press('Shift+F10');
	await copy('Copy file name');
	await expect.poll(copied).toBe('a.ts');
	await expect(details).toBeFocused();
	const code = page.locator('.cm-content');
	await code.focus();
	await page.keyboard.insertText('// edited');
	await action('wrap lines').click();
	await expect(code).toHaveClass(/cm-lineWrapping/);
	await expect(code).toContainText('// edited');
	await action('save file').click();
	await expect
		.poll(() => readFileSync(path.join(project, 'src/a.ts'), 'utf8'))
		.toContain('// edited');
});
