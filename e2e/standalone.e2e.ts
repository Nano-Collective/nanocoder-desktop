import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {type ElectronApplication, expect, test} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';

// Answers `trust` like Nanocoder 1.32.0 but keeps its records beside the CLI,
// so the standalone folder stays empty until a session starts in it.
const TRUST_WRAPPER = `import {appendFileSync, existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const grants = join(here, 'trust-grants');
const cwd = process.cwd();
const granted = () =>
	existsSync(grants) && readFileSync(grants, 'utf8').split('\\n').includes(cwd);
if (process.argv[2] === 'trust') {
	const args = process.argv.slice(3);
	appendFileSync(join(here, 'trust-calls'), JSON.stringify({cwd, args}) + '\\n');
	if (args[0] === '--status' && args[1] === '--json')
		process.stdout.write(JSON.stringify({path: cwd, status: granted() ? 'trusted' : 'not-trusted', summary: 'It will run no MCP servers.', fingerprint: 'fingerprint-1'}));
	else if (args[0] === '--grant' && args[1] === 'fingerprint-1') appendFileSync(grants, cwd + '\\n');
	else process.exitCode = 1;
} else if (!granted()) {
	process.stderr.write('[nanocoder] Directory ' + cwd + ' is not trusted. Pass --trust-directory to bypass the disclaimer for this run only, or set NANOCODER_TRUST_DIRECTORY=1 to trust this directory permanently.\\n');
	process.exitCode = 1;
} else {
	await import('./fake-nanocoder.mjs');
}
`;

let work: string;
let app: ElectronApplication | undefined;

test.afterEach(async () => {
	await app?.close();
	app = undefined;
	if (work) rmSync(work, {recursive: true, force: true});
});

test('DEC-62 an empty standalone folder opens without the trust question and its thread gets no files, Git or terminal', async () => {
	work = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-standalone-e2e-')),
	);
	const dist = path.join(work, 'nanocoder', 'dist');
	const cli = path.join(dist, 'cli.js');
	const profile = path.join(work, 'profile');
	const userProject = path.join(work, 'project');
	mkdirSync(dist, {recursive: true});
	mkdirSync(userProject);
	writeFileSync(
		path.join(work, 'nanocoder', 'package.json'),
		JSON.stringify({
			name: '@nanocollective/nanocoder',
			version: '9.9.9',
			type: 'module',
			bin: {nanocoder: 'dist/cli.js'},
		}),
	);
	copyFileSync(
		'source/main/nanocoder/fixtures/fake-nanocoder.mjs',
		path.join(dist, 'fake-nanocoder.mjs'),
	);
	writeFileSync(cli, TRUST_WRAPPER);
	app = await electron.launch({
		args: ['.', `--user-data-dir=${path.join(work, 'profile')}`],
		env: qaEnvironment(process.env, {cliPath: cli, nodePath: process.execPath}),
	});
	const page = await app.firstWindow();
	const folder = path.join(realpathSync.native(profile), 'standalone');
	const choose = (root: string) =>
		app?.evaluate(({dialog}, root) => {
			const state = globalThis as unknown as {trustPrompts: number};
			state.trustPrompts ??= 0;
			dialog.showOpenDialog = (async () => ({
				canceled: false,
				filePaths: [root],
			})) as typeof dialog.showOpenDialog;
			dialog.showMessageBox = (async () => {
				state.trustPrompts++;
				return {response: 0, checkboxChecked: false};
			}) as typeof dialog.showMessageBox;
		}, root);
	const trustPrompts = () =>
		app?.evaluate(
			() => (globalThis as unknown as {trustPrompts: number}).trustPrompts,
		);
	await choose(folder);

	const result = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const standalone = await desktop.getStandaloneProject({});
		if (!standalone.ok) throw new Error(standalone.error.message);
		const projectId = standalone.value.id;
		const again = await desktop.getStandaloneProject({});
		const listed = await desktop.listProjects({});
		// Changed after the project exists, so only Preferences can explain the thread's mode.
		await desktop.updateSettings({patch: {defaultMode: 'plan'}});
		const opened = await desktop.openProject({projectId});
		const created = await desktop.createThread({projectId});
		if (!created.ok) throw new Error(created.error.message);
		const threadId = created.value.id;
		const unsubscribe = desktop.onProjectEvent(event => {
			if (event.type !== 'turn' || event.threadId !== threadId) return;
			for (const item of event.events)
				if (item.type === 'permission')
					void desktop.answerThreadPermission({
						projectId,
						threadId,
						requestId: item.request.id,
						optionId:
							item.request.options.find(option => option.kind === 'reject_once')
								?.id ?? '',
					});
		});
		const prompted = await desktop
			.promptThread({projectId, threadId, text: 'standalone request'})
			.finally(unsubscribe);
		const code = (value: {
			ok: boolean;
			error?: {code: string; message: string};
		}) => (value.ok ? 'ok' : `${value.error?.code}: ${value.error?.message}`);
		return {
			standalone: standalone.value,
			sameProject: again.ok && again.value.id === projectId,
			listed: listed.ok ? listed.value.map(project => project.id) : null,
			opened: opened.ok ? opened.value.status : opened.error.code,
			mode: created.value.mode,
			prompted: prompted.ok,
			files: code(await desktop.files.list({projectId, path: ''})),
			git: code(await desktop.review.status({projectId})),
			checkpoints: code(
				await desktop.checkpoint({projectId, threadId, action: 'list'}),
			),
			terminal: code(await desktop.terminal.start({projectId})),
			browser: code(await desktop.browser.get({projectId})),
			defaultMode: code(
				await desktop.setProjectDefaultMode({projectId, mode: 'normal'}),
			),
			discovered: await desktop.discoverSessions({projectId}),
			reserved: code(await desktop.addProject({})),
		};
	});
	expect(result.standalone).toMatchObject({
		scope: 'standalone',
		canonicalRoot: folder,
		sessionCwd: folder,
		displayName: 'Standalone',
	});
	expect(result.sameProject).toBe(true);
	expect(result.listed).not.toContain(result.standalone.id);
	expect(result.opened).toBe('opened');
	expect(await trustPrompts()).toBe(0);
	const calls = readFileSync(path.join(dist, 'trust-calls'), 'utf8')
		.trim()
		.split('\n')
		.map(line => JSON.parse(line) as {cwd: string; args: string[]});
	expect(calls).toEqual([
		{cwd: folder, args: ['--status', '--json']},
		{cwd: folder, args: ['--grant', 'fingerprint-1']},
	]);
	if (process.platform !== 'win32')
		expect(statSync(folder).mode & 0o777).toBe(0o700);
	expect(result.mode).toBe('plan');
	expect(result.prompted).toBe(true);
	expect(result.files).toBe('DENIED: Standalone threads have no project files');
	expect(result.git).toBe('DENIED: Standalone threads have no project files');
	expect(result.checkpoints).toBe(
		'DENIED: Standalone threads have no project files',
	);
	expect(result.terminal).toBe('DENIED: Standalone threads have no terminal');
	expect(result.browser).toMatch(/^NOT_FOUND|^DENIED/);
	expect(result.defaultMode).toBe(
		'DENIED: Standalone threads use the default mode from Preferences',
	);
	expect(result.discovered).toEqual({ok: true, value: []});
	expect(result.reserved).toBe(
		'DENIED: This folder is kept for standalone threads; choose another folder',
	);

	// A folder the user picks still gets the native question (DEC-30).
	await choose(userProject);
	const user = await page.evaluate(async () => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const added = await desktop.addProject({});
		if (!added.ok || added.value.status !== 'selected')
			throw new Error('Expected the picked folder');
		const opened = await desktop.openProject({
			projectId: added.value.project.id,
		});
		return opened.ok ? opened.value.status : opened.error.code;
	});
	expect(user).toBe('opened');
	expect(await trustPrompts()).toBe(1);
});
