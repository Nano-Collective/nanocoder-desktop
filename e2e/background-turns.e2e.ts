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
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openFolderFromPalette} from './qa/open-folder';

// CHAT-22, DEC-46: a turn in another project keeps running, says so in the rail, and quitting
// never ends it silently.
const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-bg-')));
const fakeCli = path.join(work, 'nanocoder', 'dist', 'cli.js');
let app: ElectronApplication | undefined;
let page: Page;
const profiles = new Set<string>();

async function launch(
	env: Record<string, string> = {},
	profile = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-bg-profile-')),
	),
) {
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
	profiles.add(profile);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${profile}`],
		env: qaEnvironment(
			{...process.env, ...env},
			{cliPath: fakeCli, nodePath: process.execPath},
		),
	});
	page = await app.firstWindow();
	// The id of every permission request and activity update the app is shown, through the real bridge.
	await page.evaluate(() => {
		const seen: string[] = [];
		const activity: Array<{
			projectId: string;
			status: string;
			sequence: number;
		}> = [];
		const state = window as unknown as {
			permissionIds: string[];
			activityEvents: typeof activity;
			desktop: DesktopApi;
		};
		state.permissionIds = seen;
		state.activityEvents = activity;
		state.desktop.onProjectEvent(event => {
			if (event.type === 'project-activity') {
				activity.push({
					projectId: event.projectId,
					status: event.status,
					sequence: event.sequence,
				});
				return;
			}
			if (event.type !== 'turn') return;
			for (const item of event.events)
				if (item.type === 'permission') seen.push(item.request.id);
		});
	});
	return profile;
}

test.afterEach(async () => {
	await app?.close().catch(() => undefined);
	app = undefined;
});

test.afterAll(() => {
	for (const profile of profiles)
		rmSync(profile, {recursive: true, force: true});
	rmSync(work, {recursive: true, force: true});
});

function project(name: string): string {
	const dir = path.join(work, name);
	mkdirSync(dir, {recursive: true});
	return dir;
}

async function openFolder(folder: string) {
	await app?.evaluate(({dialog}, picked) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [picked],
		})) as typeof dialog.showOpenDialog;
		// The trust prompt: the first button trusts the folder.
		dialog.showMessageBox = (async () => ({
			response: 1,
			checkboxChecked: false,
		})) as typeof dialog.showMessageBox;
	}, folder);
	await openFolderFromPalette(page, folder);
}

async function startTurn() {
	await page.getByRole('textbox', {name: 'message', exact: true}).fill('go');
	await page.getByRole('button', {name: 'send', exact: true}).click();
	await expect(
		page.getByRole('region', {name: 'Permission request'}),
	).toBeVisible();
}

test('CHAT-22 a turn waiting for approval in another project is marked in the rail, stays unanswered, and the marker opens it', async () => {
	await launch();
	await openFolder(project('alpha-project'));
	await startTurn();
	// The thread's own state still arrives while activity events are published beside it.
	const selected = page.locator('.thread-row[data-selected="true"]');
	await expect(selected.getByRole('button')).toHaveAccessibleName(
		`${await selected.locator('.thread-title').innerText()} · approval required`,
	);
	await openFolder(project('beta-project'));
	const alpha = page.getByRole('region', {name: 'alpha-project threads'});
	const marker = alpha.getByRole('button', {name: / · approval required$/});
	await expect(marker).toBeVisible();
	await expect(marker.locator('.thread-indicator')).toHaveAttribute(
		'data-indicator',
		'waiting-approval',
	);
	await page
		.getByRole('button', {name: 'Collapse alpha-project chats'})
		.click();
	await expect(alpha).toHaveCount(0);
	await expect(
		page.locator('.project-navigation-row .thread-indicator'),
	).toHaveCount(0);
	await page.getByRole('button', {name: 'Expand alpha-project chats'}).click();
	// The new project has no request of its own, and nothing was answered for the old one.
	await expect(
		page.getByRole('region', {name: 'Permission request'}),
	).toHaveCount(0);
	await marker.click();
	await expect(
		page.getByRole('region', {name: 'Permission request'}),
	).toContainText('execute_bash: echo hi');
	await expect(alpha).toHaveCount(0);
	await expect(selected.locator('.thread-indicator')).toHaveAttribute(
		'data-indicator',
		'waiting-approval',
	);
});

async function stubQuitQuestion(response: number) {
	await app?.evaluate(({dialog}, answer) => {
		const state = globalThis as {exitQuestions?: unknown[]};
		state.exitQuestions = [];
		dialog.showMessageBox = (async (...args: unknown[]) => {
			state.exitQuestions?.push(args.at(-1));
			return {response: answer, checkboxChecked: false};
		}) as typeof dialog.showMessageBox;
	}, response);
}

const quitQuestions = () =>
	app?.evaluate(
		() =>
			(globalThis as {exitQuestions?: Array<{message: string; detail: string}>})
				.exitQuestions ?? [],
	) ?? Promise.resolve([]);

const quit = () =>
	app
		?.evaluate(({app: electronApp}) => {
			electronApp.quit();
		})
		.catch(() => undefined);

test('CHAT-22 quitting with an unfinished turn asks first, keeps working when told to, and ends it only when told to', async () => {
	const profile = await launch({NANOCODER_E2E_EXIT_PROMPT: '1'});
	await openFolder(project('alpha-quit'));
	await startTurn();
	await stubQuitQuestion(0);
	await quit();
	await expect.poll(async () => (await quitQuestions()).length).toBe(1);
	expect((await quitQuestions())[0].message).toBe(
		'alpha-quit still has a turn that is running or waiting for you.',
	);
	// Still there, with its request still waiting.
	await expect(
		page.getByRole('region', {name: 'Permission request'}),
	).toBeVisible();
	await stubQuitQuestion(2);
	const closed = app?.waitForEvent('close');
	await quit();
	await closed;
	app = undefined;
	await launch({}, profile);
	await expect(
		page.getByRole('button', {name: /go.*interrupted/i}),
	).toBeVisible();
});
