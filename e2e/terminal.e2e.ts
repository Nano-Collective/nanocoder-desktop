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
import type {IpcResult} from '@/shared/ipc';
import type {TerminalRequests, TerminalSnapshot} from '@/shared/terminal';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolderButton} from './qa/open-folder';
import {openSeededProject} from './qa/seeded-project';
import {visibleTextContrast} from './qa/ui-contrast';
import {openWorkbenchTab} from './qa/workbench';

let work: string;
let app: ElectronApplication;
let page: Page;
let projectId: string;

function call<K extends keyof TerminalRequests>(
	key: K,
	request: TerminalRequests[K],
): Promise<IpcResult<TerminalSnapshot>> {
	return page.evaluate(
		({key, request}) => {
			const api = (window as unknown as {desktop: DesktopApi}).desktop.terminal;
			return (
				api[key] as (request: unknown) => Promise<IpcResult<TerminalSnapshot>>
			)(request);
		},
		{key, request},
	);
}

test.beforeEach(async () => {
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-terminal-')));
	mkdirSync(path.join(work, 'project'));
	const home = path.join(work, 'home');
	mkdirSync(home);
	for (const profile of ['.zshrc', '.bash_profile', '.bashrc']) {
		writeFileSync(
			path.join(home, profile),
			"PS1='$ '\nPROMPT='$ '\nHISTFILE=/dev/null\n",
		);
	}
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
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(
			{...process.env, HOME: home},
			{
				cliPath: path.join(work, 'nanocoder/dist/cli.js'),
				nodePath: process.execPath,
			},
		),
	});
	page = await app.firstWindow();
	// These cases drive the manual start path; settings.e2e.ts covers auto-start.
	const manual = await page.evaluate(() =>
		(window as unknown as {desktop: DesktopApi}).desktop.updateSettings({
			patch: {terminalAutoStart: false},
		}),
	);
	if (!manual.ok) throw new Error('Auto-start was not turned off');
	await page.reload();
	// The workspace mounts after the first-run check, and only then hears project events.
	await expect(openProjectFolderButton(page)).toBeEnabled();
	await app.evaluate(
		({dialog}, root) => {
			dialog.showOpenDialog = (async () => ({
				canceled: false,
				filePaths: [root],
			})) as typeof dialog.showOpenDialog;
		},
		path.join(work, 'project'),
	);
	const added = await page.evaluate(() =>
		(window as unknown as {desktop: DesktopApi}).desktop.addProject({}),
	);
	if (!added.ok || added.value.status !== 'selected')
		throw new Error('Project was not added');
	projectId = added.value.project.id;
	const opened = await page.evaluate(
		projectId =>
			(window as unknown as {desktop: DesktopApi}).desktop.openProject({
				projectId,
			}),
		projectId,
	);
	expect(opened).toMatchObject({ok: true, value: {status: 'opened'}});
});

test.afterEach(async () => {
	await app.close().catch(() => {});
	rmSync(work, {recursive: true, force: true});
});

async function nestedServer(): Promise<number[]> {
	const started = await call('start', {projectId});
	if (!started.ok)
		throw new Error(
			`Terminal start failed (${started.error.code}): ${started.error.message}`,
		);
	expect(started.value).toMatchObject({projectId, status: 'running'});
	const child = path.join(work, 'child.cjs');
	const parent = path.join(work, 'parent.cjs');
	writeFileSync(
		child,
		'process.on("SIGTERM",()=>{}); process.on("SIGHUP",()=>{}); require("node:net").createServer().listen(0,"127.0.0.1",()=>console.log("CHILD_PID="+process.pid));',
	);
	writeFileSync(
		parent,
		'process.on("SIGTERM",()=>{}); process.on("SIGHUP",()=>{}); console.log("PARENT_PID="+process.pid); const child=require("node:child_process").spawn(process.execPath,[process.argv[2]],{stdio:["ignore","pipe","inherit"]}); child.stdout.pipe(process.stdout);',
	);
	const prefix =
		process.platform === 'win32' &&
		!started.value.shell?.toLowerCase().endsWith('cmd.exe')
			? '& '
			: '';
	expect(
		await call('write', {
			projectId,
			data: `${prefix}"${process.execPath}" "${parent}" "${child}"\r`,
		}),
	).toEqual({ok: true, value: null});
	let pids: number[] = [];
	await expect
		.poll(async () => {
			const result = await call('get', {projectId});
			if (!result.ok) return 0;
			pids = [
				...result.value.output.matchAll(/(?:PARENT|CHILD)_PID=(\d+)/gu),
			].map(value => Number(value[1]));
			return pids.length;
		})
		.toBe(2);
	for (const pid of pids) expect(() => process.kill(pid, 0)).not.toThrow();
	return pids;
}

async function expectGone(pids: number[]): Promise<void> {
	await expect
		.poll(() =>
			pids.every(pid => {
				try {
					process.kill(pid, 0);
					return false;
				} catch {
					return true;
				}
			}),
		)
		.toBe(true);
}

test('TERM-07 stop kills a parent node server and its child across process groups', async () => {
	const pids = await nestedServer();
	expect(await call('stop', {projectId})).toMatchObject({
		ok: true,
		value: {status: 'stopped'},
	});
	await expectGone(pids);
});

test('TERM-07 project switch waits for the old server tree to stop', async () => {
	const pids = await nestedServer();
	const oldProjectId = projectId;
	const other = path.join(work, 'other');
	mkdirSync(other);
	await app.evaluate(({dialog}, root) => {
		dialog.showOpenDialog = (async () => ({
			canceled: false,
			filePaths: [root],
		})) as typeof dialog.showOpenDialog;
	}, other);
	const selected = await page.evaluate(async () => {
		const api = (window as unknown as {desktop: DesktopApi}).desktop;
		const added = await api.addProject({});
		if (!added.ok || added.value.status !== 'selected')
			throw new Error('No project');
		return api.openProject({projectId: added.value.project.id});
	});
	expect(selected).toMatchObject({ok: true, value: {status: 'opened'}});
	await expectGone(pids);
	expect(
		await call('write', {projectId: oldProjectId, data: 'never\r'}),
	).toMatchObject({ok: false, error: {code: 'DENIED'}});
});

test('TERM-07 app quit awaits the whole server tree', async () => {
	const pids = await nestedServer();
	await app.close();
	await expectGone(pids);
});

test('TERM-01 a native utility-process crash leaves main alive and cleans the server tree', async () => {
	const pids = await nestedServer();
	const workerPid = await app.evaluate(
		({app}) =>
			app
				.getAppMetrics()
				.find(
					metric =>
						metric.name === 'Nanocoder project terminal' ||
						metric.serviceName === 'Nanocoder project terminal',
				)?.pid,
	);
	expect(workerPid).toBeTruthy();
	process.kill(workerPid ?? 0, 'SIGKILL');
	await expect
		.poll(async () => {
			const state = await call('get', {projectId});
			return state.ok ? state.value.status : 'unavailable';
		})
		.toBe('failed');
	await expectGone(pids);
	expect(
		await page.evaluate(() =>
			(window as unknown as {desktop: DesktopApi}).desktop.getAppInfo(),
		),
	).toMatchObject({ok: true});
	expect(await call('restart', {projectId})).toMatchObject({
		ok: true,
		value: {status: 'running'},
	});
});

test('TERM-12 agent command approval metadata never starts or writes the user PTY', async () => {
	await openSeededProject(page, path.join(work, 'project'));
	await openWorkbenchTab(page, 'terminal');
	const created = await page.evaluate(
		projectId =>
			(window as unknown as {desktop: DesktopApi}).desktop.createThread({
				projectId,
			}),
		projectId,
	);
	if (!created.ok) throw new Error('No fixture thread');
	const threadId = created.value.id;
	const prompting = page.evaluate(
		({projectId, threadId}) =>
			(window as unknown as {desktop: DesktopApi}).desktop.promptThread({
				projectId,
				threadId,
				text: 'fixture command',
			}),
		{projectId, threadId},
	);
	await expect
		.poll(async () => {
			const state = await call('get', {projectId});
			return state.ok ? state.value.agentCommand?.approval : undefined;
		})
		.toBe('pending');
	const snapshot = await page.evaluate(
		({projectId, threadId}) =>
			(window as unknown as {desktop: DesktopApi}).desktop.getThreadSnapshot({
				projectId,
				threadId,
			}),
		{projectId, threadId},
	);
	if (!snapshot.ok) throw new Error('No fixture snapshot');
	const permission = snapshot.value.events.find(
		event => event.type === 'permission',
	);
	if (!permission || permission.type !== 'permission')
		throw new Error('No fixture permission');
	const optionId = permission.request.options.find(
		option => option.kind === 'allow_once',
	)?.id;
	if (!optionId) throw new Error('No fixture allow option');
	const answer = await page.evaluate(
		request =>
			(
				window as unknown as {desktop: DesktopApi}
			).desktop.answerThreadPermission(request),
		{projectId, threadId, requestId: permission.request.id, optionId},
	);
	expect(answer).toMatchObject({ok: true});
	await prompting;
	expect(await call('get', {projectId})).toMatchObject({
		ok: true,
		value: {
			status: 'stopped',
			shell: null,
			output: '',
			agentCommand: {command: 'echo hi', approval: 'allowed'},
		},
	});
	await expect(page.locator('.terminal-panel')).not.toContainText('echo hi');
	// Preserve cross-platform metadata checks; the printf UI fixture is POSIX.
	if (process.platform === 'win32') return;
	await page.locator(`[data-thread-id="${threadId}"] .thread-open`).click();
	await openWorkbenchTab(page, 'terminal');
	await page.getByRole('button', {name: 'start terminal', exact: true}).click();
	await expect(
		page.getByRole('textbox', {name: 'your terminal input'}),
	).toBeFocused();
	// xterm can have focus while the login shell is still starting.
	const view = page.locator('.terminal-view');
	await expect(view).toContainText('$');
	await page.keyboard.insertText(
		"printf '\\165\\163\\145\\162\\040\\164\\145\\162\\155\\151\\156\\141\\154\\040\\162\\145\\141\\144\\171\\n'",
	);
	await page.keyboard.press('Enter');
	await expect(view).toContainText('user terminal ready');
	const draft = page.getByRole('textbox', {name: 'message', exact: true});
	await page.setViewportSize({width: 1240, height: 900});
	await draft.fill('kept terminal QA draft');
	const screenshots = path.resolve('.qa/terminal-ui');
	mkdirSync(screenshots, {recursive: true});
	for (const theme of ['dark', 'light']) {
		await page.evaluate(theme => {
			document.documentElement.dataset.theme = theme;
		}, theme);
		for (const width of [1240, 1020, 840]) {
			await page.setViewportSize({width, height: 900});
			await page.getByRole('button', {name: 'close terminal panel'}).click();
			await expect(draft).toBeEditable();
			await draft.fill(`kept ${theme} ${width} terminal QA draft`);
			await expect(draft).toHaveValue(
				`kept ${theme} ${width} terminal QA draft`,
			);
			await expect(
				page.getByRole('button', {name: 'send', exact: true}),
			).toBeEnabled();
			await openWorkbenchTab(page, 'terminal');
			await expect(page.locator('.terminal-view')).toBeVisible();
			await expect(view).toContainText('user terminal ready');
			await expect(
				view.locator('.xterm-rows > div').filter({hasText: /^%\s*$/}),
			).toHaveCount(0);
			if (width === 1240)
				expect(
					await draft.evaluate(input => {
						const rect = input.getBoundingClientRect();
						const dock = document
							.querySelector('.terminal-panel')
							?.getBoundingClientRect();
						return (
							dock !== undefined &&
							rect.top >= 0 &&
							rect.right <= dock.left &&
							rect.left >= 0 &&
							rect.right <= innerWidth
						);
					}),
				).toBe(true);
			await expect
				.poll(async () => {
					const state = await call('get', {projectId});
					if (!state.ok) return false;
					return page
						.locator('.xterm-screen')
						.evaluate(
							(screen, cols) =>
								screen.clientWidth > 0 &&
								screen.clientWidth <=
									(screen.parentElement?.clientWidth ?? 0) &&
								cols >= 2,
							state.value.cols,
						);
				})
				.toBe(true);
			expect(await visibleTextContrast(page, theme)).toEqual([]);
			const geometry = await page
				.locator('.terminal-panel')
				.evaluate(element => ({
					width: element.clientWidth,
					scrollWidth: element.scrollWidth,
					height: element.clientHeight,
					ligatures: getComputedStyle(
						element.querySelector('.terminal-view') ?? element,
					).fontVariantLigatures,
				}));
			expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width);
			expect(geometry.height).toBeGreaterThan(240);
			expect(geometry.ligatures).toBe('none');
			const viewportColors = await page
				.locator('.xterm-viewport')
				.evaluate(viewport => ({
					actual: getComputedStyle(viewport).backgroundColor,
					expected: getComputedStyle(
						viewport.closest('.terminal-panel') ?? viewport,
					).backgroundColor,
					token: getComputedStyle(viewport)
						.getPropertyValue('--colors-surface')
						.trim(),
				}));
			expect(viewportColors.actual).toBe(viewportColors.expected);
			console.info('[terminal-ui] viewport', theme, width, viewportColors);
			await page.screenshot({
				path: path.join(screenshots, `terminal-${theme}-${width}.png`),
			});
		}
	}
});

test('TERM-01/04/07 built main hosts a real UTF-8 PTY and stop leaves no nested server', async () => {
	test.skip(
		process.platform === 'win32',
		'POSIX shell fixture; Windows tree coverage requires its PowerShell fixture',
	);
	expect(await call('start', {projectId})).toMatchObject({
		ok: true,
		value: {status: 'running'},
	});
	const server = path.join(work, 'server.cjs');
	writeFileSync(
		server,
		'process.on("SIGTERM",()=>{}); process.on("SIGHUP",()=>{}); require("node:net").createServer().listen(0,"127.0.0.1",()=>process.stdout.write("SERVER_PID="+process.pid+"\\n"));',
	);
	await call('write', {projectId, data: `"${process.execPath}" "${server}"\r`});
	let serverPid = 0;
	await expect
		.poll(async () => {
			const result = await call('get', {projectId});
			if (!result.ok) return false;
			const match = /SERVER_PID=(\d+)/u.exec(result.value.output);
			if (match) serverPid = Number(match[1]);
			return !!match;
		})
		.toBe(true);
	expect(() => process.kill(serverPid, 0)).not.toThrow();
	expect(await call('stop', {projectId})).toMatchObject({
		ok: true,
		value: {status: 'stopped', output: ''},
	});
	await expect
		.poll(() => {
			try {
				process.kill(serverPid, 0);
				return true;
			} catch {
				return false;
			}
		})
		.toBe(false);
	expect(await call('restart', {projectId})).toMatchObject({
		ok: true,
		value: {status: 'running'},
	});
	await call('write', {
		projectId,
		data: "printf '\\143\\141\\146\\303\\251 😀\\n'\r",
	});
	await expect
		.poll(async () => {
			const result = await call('get', {projectId});
			return result.ok && result.value.output.includes('café 😀');
		})
		.toBe(true);
});
