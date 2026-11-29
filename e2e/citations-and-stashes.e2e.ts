import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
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
import {MAX_STASH_LENGTH} from '@/shared/composer';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openFolderFromPalette} from './qa/open-folder';
import {turnEnded} from './qa/turn-state';
import {visibleTextContrast} from './qa/ui-contrast';

const work = realpathSync.native(
	mkdtempSync(path.join(tmpdir(), 'nd-cite-stash-e2e-')),
);
const fakeCli = path.join(work, 'nanocoder', 'dist', 'cli.js');
const modKey = process.platform === 'darwin' ? 'Meta' : 'Control';
let app: ElectronApplication;
let appOpen = false;
let page: Page;
let profile: string;

function project(name: string, mode?: string): string {
	const dir = path.join(work, name);
	mkdirSync(dir);
	if (mode) writeFileSync(path.join(dir, '.fake-nanocoder'), mode);
	return dir;
}

async function openFolder(folder: string): Promise<void> {
	await app.evaluate(({dialog}, picked) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [picked],
		})) as typeof dialog.showOpenDialog;
	}, folder);
	await openFolderFromPalette(page, folder, 'opened');
}

async function closeApp(): Promise<void> {
	if (!appOpen) return;
	appOpen = false;
	await app.close();
}

const input = () => page.getByRole('textbox', {name: 'message'});
const conversation = () => page.getByRole('list', {name: 'Conversation'});
const citeRegion = () =>
	page.getByRole('region', {name: 'cite selected passage'});
const stashListbox = () => page.getByRole('listbox', {name: 'stashed drafts'});

async function selectTextIn(selector: string, index = 0): Promise<void> {
	await page.evaluate(
		({sel, idx}) => {
			const nodes = document.querySelectorAll(sel);
			const target = nodes[idx];
			if (!target) throw new Error(`Missing element ${sel}[${idx}]`);
			const range = document.createRange();
			range.selectNodeContents(target);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		},
		{sel: selector, idx: index},
	);
}

test.beforeAll(() => {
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
});

test.beforeEach(async () => {
	profile = mkdtempSync(path.join(work, 'profile-'));
	app = await electron.launch({
		args: ['.', `--user-data-dir=${profile}`],
		env: qaEnvironment(process.env, {
			cliPath: fakeCli,
			nodePath: process.execPath,
		}),
	});
	appOpen = true;
	page = await app.firstWindow();
	// Avoid mid-fade toast opacity transitions during page-wide contrast checks.
	await page.emulateMedia({reducedMotion: 'reduce'});
	expect(page.url()).toMatch(/^app:\/\/renderer\//);
});

test.afterEach(closeApp);

test.afterAll(() => {
	rmSync(work, {recursive: true, force: true});
});

test('selecting inside one assistant message exposes cite with optional comment, attaches once, and blocks non-assistant selections', async () => {
	await openFolder(project('cite-flow', 'files'));
	for (const prompt of [
		'first assistant question',
		'second assistant question',
	]) {
		await input().fill(prompt);
		await page.getByRole('button', {name: 'send', exact: true}).click();
		await expect(turnEnded(page)).toBeVisible();
		await expect(conversation()).toContainText(prompt);
	}

	// Selecting text in a user message must not expose cite.
	await selectTextIn('.gate-message-user .stream-plain', 0);
	await expect(citeRegion()).toHaveCount(0);

	// Selecting text across two assistant messages must not expose cite.
	await page.evaluate(() => {
		const rows = document.querySelectorAll('[data-cite-row-key]');
		if (rows.length < 2) throw new Error('Expected two assistant rows');
		const range = document.createRange();
		range.setStart(rows[0], 0);
		range.setEnd(rows[1], rows[1].childNodes.length);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	});
	await expect(citeRegion()).toHaveCount(0);

	// Selecting inside a single assistant message exposes cite with comment input.
	await selectTextIn('[data-cite-row-key]', 0);
	await expect(citeRegion()).toBeVisible();
	for (const theme of ['dark', 'light']) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});

	const commentBox = citeRegion().getByRole('textbox', {
		name: 'optional comment on cited passage',
	});
	await commentBox.fill('focus on this part');
	await citeRegion().getByRole('button', {name: 'cite', exact: true}).click();
	await expect(citeRegion()).toHaveCount(0);

	const chips = page.locator('.composer-chip-citation');
	await expect(chips).toHaveCount(1);
	await expect(chips.first()).toContainText('focus on this part');

	// Attach a second citation and remove it via its remove button.
	await selectTextIn('[data-cite-row-key]', 1);
	await expect(citeRegion()).toBeVisible();
	await citeRegion().getByRole('button', {name: 'cite', exact: true}).click();
	await expect(chips).toHaveCount(2);
	await chips
		.nth(1)
		.getByRole('button', {name: /^remove /})
		.click();
	await expect(chips).toHaveCount(1);

	for (const theme of ['dark', 'light']) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});

	// Citations block ArrowUp prompt history recall while attached.
	await input().focus();
	await input().press('ArrowUp');
	await expect(input()).toHaveValue('');

	// Sending dispatches the citation over ACP, consumes it once and clears the chip.
	await input().fill('please elaborate on the cited line');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();
	await expect(chips).toHaveCount(0);
	await expect(conversation()).toContainText('cited: “');
	const citedReply = conversation().locator('.gate-message-agent').last();
	await expect(citedReply).toContainText(
		'comment received: Cited assistant passage:',
	);
	await expect(citedReply).toContainText('Comment: focus on this part');

	// A follow-up message carries no stale citation on the UI or over ACP.
	await input().fill('plain follow-up');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();
	await expect(
		conversation().locator('.gate-message-user').last(),
	).not.toContainText('cited:');
	const plainReply = conversation().locator('.gate-message-agent').last();
	await expect(plainReply).not.toContainText('Cited assistant passage:');
	await expect(plainReply).not.toContainText('focus on this part');
});

test('Cmd/Ctrl+S stashes drafts, restores single or multi-stash via keyboard menu, refuses over-limit, and ignores modals/other inputs', async () => {
	await openFolder(project('stash-flow', 'reported-usage'));

	// Stash one draft and restore it with Cmd/Ctrl+S on empty composer.
	await input().fill('  first line\nsecond line  ');
	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue('');
	await expect(conversation().locator('li')).toHaveCount(0);
	await expect(
		page.getByRole('button', {name: '1 stashed draft'}),
	).toBeVisible();

	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue('  first line\nsecond line  ');
	await expect(page.getByRole('button', {name: /stashed draft/})).toHaveCount(
		0,
	);

	// Stash two drafts to exercise the keyboard-navigable multi-stash menu.
	await input().fill('older stashed draft');
	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue('');

	await input().fill('newer stashed draft');
	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue('');
	await expect(
		page.getByRole('button', {name: '2 stashed drafts'}),
	).toBeVisible();

	// While a modal dialog (command palette) is open, Cmd/Ctrl+S must not act.
	await page.getByRole('button', {name: 'command palette'}).click();
	await page.keyboard.press(`${modKey}+s`);
	await expect(stashListbox()).toHaveCount(0);
	await page.keyboard.press('Escape');

	// While focused in the find input or a find-bar button, Cmd/Ctrl+S must not act.
	await page.keyboard.press(`${modKey}+f`);
	const findInput = page.getByRole('searchbox');
	await expect(findInput).toBeFocused();
	await findInput.fill('query');
	await findInput.press(`${modKey}+s`);
	await expect(stashListbox()).toHaveCount(0);
	const closeFindButton = page.getByRole('button', {name: 'close find'});
	await closeFindButton.focus();
	await closeFindButton.press(`${modKey}+s`);
	await expect(stashListbox()).toHaveCount(0);
	await closeFindButton.click();

	// Empty composer + 2 stashes opens the listbox menu.
	await input().focus();
	await input().press(`${modKey}+s`);
	await expect(stashListbox()).toBeVisible();
	await expect(stashListbox().getByRole('option')).toHaveCount(2);

	for (const theme of ['dark', 'light']) {
		await page.evaluate(value => {
			document.documentElement.dataset.theme = value;
		}, theme);
		expect(await visibleTextContrast(page, theme)).toEqual([]);
	}
	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});

	// ArrowDown selects the older draft; Enter pops and restores it.
	await stashListbox().press('ArrowDown');
	await stashListbox().press('Enter');
	await expect(stashListbox()).toHaveCount(0);
	await expect(input()).toHaveValue('older stashed draft');
	await expect(
		page.getByRole('button', {name: '1 stashed draft'}),
	).toBeVisible();

	// Fill the shelf to its ten item limit and walk to the last option. The
	// active option must remain visible as keyboard navigation scrolls the list.
	await input().press(`${modKey}+s`);
	for (let index = 0; index < 8; index++) {
		await input().fill(`keyboard stash ${index}`);
		await input().press(`${modKey}+s`);
	}
	await expect(
		page.getByRole('button', {name: '10 stashed drafts'}),
	).toBeVisible();
	await input().press(`${modKey}+s`);
	const options = stashListbox().getByRole('option');
	for (let index = 0; index < 9; index++)
		await stashListbox().press('ArrowDown');
	const lastOption = options.nth(9);
	await expect(lastOption).toHaveAttribute('aria-selected', 'true');
	await expect(lastOption).toBeInViewport();
	await stashListbox().press('Escape');

	// Over-limit draft is refused visibly without truncating or clearing.
	const oversized = 's'.repeat(MAX_STASH_LENGTH + 5);
	await input().fill(oversized);
	await input().press(`${modKey}+s`);
	await expect(page.getByRole('alert')).toContainText('characters');
	await expect(input()).toHaveValue(oversized);
});

test('citations and stashed drafts survive renderer reload in memory and stay out of profile files and diagnostics', async () => {
	const commentSentinel = 'CITATION_SENTINEL_73_NEVER_PERSIST';
	const stashSentinel = 'STASH_SENTINEL_73_NEVER_PERSIST';
	const root = project('cite-stash-privacy', 'files');
	await openFolder(root);

	await input().fill('generate a reply to cite');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();

	await selectTextIn('[data-cite-row-key]', 0);
	await expect(citeRegion()).toBeVisible();
	await citeRegion()
		.getByRole('textbox', {name: 'optional comment on cited passage'})
		.fill(commentSentinel);
	await citeRegion().getByRole('button', {name: 'cite', exact: true}).click();
	await expect(page.locator('.composer-chip-citation')).toHaveCount(1);

	await input().fill(stashSentinel);
	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue('');
	await expect(
		page.getByRole('button', {name: '1 stashed draft'}),
	).toBeVisible();

	// Reload the renderer; both citation and stashed draft survive in main memory.
	await page.reload();
	await openFolder(root);
	await expect(page.locator('.composer-chip-citation')).toHaveCount(1);
	await expect(page.locator('.composer-chip-citation')).toContainText(
		commentSentinel,
	);
	await expect(
		page.getByRole('button', {name: '1 stashed draft'}),
	).toBeVisible();
	await input().focus();
	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue(stashSentinel);

	// Re-stash so the stash sentinel is held in main, then dispatch the surviving citation.
	await input().press(`${modKey}+s`);
	await expect(input()).toHaveValue('');
	await input().fill('send after reload');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(turnEnded(page)).toBeVisible();
	await expect(page.locator('.composer-chip-citation')).toHaveCount(0);
	await expect(
		conversation().locator('.gate-message-agent').last(),
	).toContainText(commentSentinel);

	const database = path.join(profile, 'desktop.sqlite');
	const assertNoSentinels = (file: string) => {
		const bytes = readFileSync(file);
		for (const sentinel of [commentSentinel, stashSentinel]) {
			expect(bytes.includes(sentinel), `${sentinel} found in ${file}`).toBe(
				false,
			);
		}
	};
	assertNoSentinels(database);
	if (existsSync(`${database}-wal`)) assertNoSentinels(`${database}-wal`);

	const diagnostics = await page.evaluate(async rootPath => {
		const listed = await window.desktop.listProjects({});
		if (!listed.ok) throw new Error(listed.error.message);
		const active = listed.value.find(
			projectItem => projectItem.canonicalRoot === rootPath,
		);
		if (!active) throw new Error('The sentinel project was not found');
		const capture = await window.desktop.getDiagnostics({
			projectId: active.id,
		});
		if (!capture.ok) throw new Error(capture.error.message);
		return capture.value;
	}, root);
	expect(JSON.stringify(diagnostics)).not.toContain(commentSentinel);
	expect(JSON.stringify(diagnostics)).not.toContain(stashSentinel);

	// Close the app so profile files are unlocked before scanning every file.
	await closeApp();
	const scanProfile = (dir: string) => {
		for (const entry of readdirSync(dir, {withFileTypes: true})) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) scanProfile(file);
			else if (entry.isFile()) assertNoSentinels(file);
		}
	};
	scanProfile(profile);
});
