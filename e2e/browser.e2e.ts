import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import {createServer, type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
	type ElectronApplication,
	expect,
	type Page,
	test,
} from '@playwright/test';
import type {BrowserRequests, BrowserResults} from '@/shared/browser';
import type {DesktopApi} from '@/shared/desktop-api';
import type {IpcResult} from '@/shared/ipc';
import {electron} from './qa/electron';
import {qaEnvironment} from './qa/environment';
import {openProjectFolderButton} from './qa/open-folder';
import {openWorkbenchTab} from './qa/workbench';

const probe = `<!doctype html><title>pending</title><script>
document.title = JSON.stringify({
	desktop: typeof window.desktop,
	require: typeof require,
	process: typeof process,
	ipcRenderer: typeof window.ipcRenderer,
	electron: typeof window.electron,
});
</script>`;

let work: string;
let app: ElectronApplication;
let page: Page;
let projectId: string;
let server: Server;
let origin: string;
let port: number;
let served: string[];

const PUBLIC_HOST = 'public-site.test';
const publicUrl = (suffix = '/') => `http://${PUBLIC_HOST}:${port}${suffix}`;

function call<K extends keyof BrowserRequests>(
	key: K,
	request: BrowserRequests[K],
): Promise<IpcResult<BrowserResults[K]>> {
	return page.evaluate(
		({key, request}) => {
			const api = (window as unknown as {desktop: DesktopApi}).desktop.browser;
			return (api[key] as (request: unknown) => Promise<IpcResult<never>>)(
				request,
			);
		},
		{key, request},
	);
}

test.beforeEach(async () => {
	served = [];
	server = createServer((request, response) => {
		served.push(`${request.headers.host?.split(':')[0]} ${request.url}`);
		if (request.url === '/branded') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(
				'<!doctype html><title>Example search</title><link rel="icon" href="/site.png">',
			);
			return;
		}
		if (request.url === '/site.png') {
			response.writeHead(200, {'Content-Type': 'image/png'});
			response.end(readFileSync('build/icon.png'));
			return;
		}
		if (request.url === '/slow') return;
		if (request.url === '/ticker') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(
				'<!doctype html><title>ticker</title><script>setInterval(() => fetch("/tick"), 50)</script>',
			);
			return;
		}
		if (request.url === '/find' || request.url === '/find-slow') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(`<!doctype html><title>Find fixture</title>
				<p>Search marker amber, first occurrence</p>
				<p style="margin-top: 125vh">Search marker amber, second occurrence</p>
				${request.url === '/find-slow' ? '<img src="/slow">' : ''}`);
			return;
		}
		if (request.url === '/frames') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(
				`<!doctype html><title>frames</title><iframe src="${publicUrl('/framed')}"></iframe><iframe src="/redirect"></iframe><object data="${publicUrl('/object')}"></object><iframe src="/local-frame"></iframe>`,
			);
			return;
		}
		if (request.url === '/cookie') {
			response.writeHead(200, {
				'Content-Type': 'text/html',
				'Set-Cookie': 'sid=abc123; Path=/; Max-Age=3600',
			});
			response.end('<!doctype html><title>cookie</title>cookie');
			return;
		}
		if (request.url === '/file.txt') {
			response.writeHead(200, {
				'Content-Type': 'text/plain',
				'Content-Disposition': 'attachment; filename="../../report.txt"',
			});
			response.end('hello download');
			return;
		}
		if (request.url === '/downloads') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(
				`<!doctype html><title>downloads</title><a id="ok" href="/file.txt">file</a><a id="pub" download href="${publicUrl('/file.txt')}">public</a>`,
			);
			return;
		}
		if (request.url === '/mailto') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(
				'<!doctype html><title>mail</title><a id="m" href="mailto:someone@example.com">mail</a>',
			);
			return;
		}
		if (request.url === '/link') {
			response.writeHead(200, {'Content-Type': 'text/html'});
			response.end(
				`<!doctype html><title>link</title><a id="l" href="${publicUrl('/x')}">go</a>`,
			);
			return;
		}
		if (request.url === '/redirect') {
			response.writeHead(302, {Location: publicUrl('/landing')});
			response.end();
			return;
		}
		response.writeHead(200, {'Content-Type': 'text/html'});
		response.end(probe);
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	port = (server.address() as AddressInfo).port;
	origin = `http://127.0.0.1:${port}`;
	work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-browser-')));
	mkdirSync(path.join(work, 'project'));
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
		args: [
			'.',
			`--user-data-dir=${path.join(work, 'profile')}`,
			`--host-resolver-rules=MAP ${PUBLIC_HOST} 127.0.0.1`,
		],
		env: qaEnvironment(process.env, {
			cliPath: path.join(work, 'nanocoder/dist/cli.js'),
			nodePath: process.execPath,
		}),
	});
	page = await app.firstWindow();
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
	server.closeAllConnections();
	await new Promise<void>(resolve => server.close(() => resolve()));
	rmSync(work, {recursive: true, force: true});
});

test('SEC-12 a test page cannot reach any desktop API', async () => {
	const opened = await call('open', {projectId, url: `${origin}/`});
	expect(opened).toMatchObject({ok: true, value: {status: 'ready'}});
	const title = await app.evaluate(({webContents}, prefix) => {
		const contents = webContents
			.getAllWebContents()
			.find(candidate => candidate.getURL().startsWith(prefix));
		return contents?.getTitle() ?? null;
	}, origin);
	expect(title).not.toBeNull();
	expect(JSON.parse(title as string)).toEqual({
		desktop: 'undefined',
		require: 'undefined',
		process: 'undefined',
		ipcRenderer: 'undefined',
		electron: 'undefined',
	});
});

test('BRW-01/BRW-05 browser data is stored apart from the app and per project', async () => {
	await call('open', {projectId, url: `${origin}/`});
	const storage = await app.evaluate(({session, webContents}, prefix) => {
		const contents = webContents
			.getAllWebContents()
			.find(candidate => candidate.getURL().startsWith(prefix));
		return {
			browser: contents?.session.storagePath ?? null,
			app: session.defaultSession.storagePath ?? null,
		};
	}, origin);
	expect(storage.browser).toContain(`browser-${projectId}`);
	expect(storage.browser).not.toBe(storage.app);
	expect(storage.browser).toContain(`${path.sep}Partitions${path.sep}`);
	expect(storage.app).not.toContain(`${path.sep}Partitions${path.sep}`);
});

const pageHosts = () =>
	app.evaluate(({webContents}) =>
		webContents.getAllWebContents().map(contents => {
			try {
				return new URL(contents.getURL()).hostname;
			} catch {
				return '';
			}
		}),
	);

test('BRW-03 a redirect from localhost to a public site stops and is reported while public browsing is off', async () => {
	const result = await call('open', {projectId, url: `${origin}/redirect`});
	expect(result).toMatchObject({ok: false, error: {code: 'DENIED'}});
	const snapshot = await call('get', {projectId});
	expect(snapshot).toMatchObject({
		ok: true,
		value: {
			status: 'failed',
			blocked: {reason: 'public-off', url: publicUrl('/landing')},
		},
	});
	expect(await pageHosts()).not.toContain(PUBLIC_HOST);
});

test('BRW-02 back, forward and reload move through the pages that were opened', async () => {
	await call('open', {projectId, url: `${origin}/a`});
	await call('open', {projectId, url: `${origin}/b`});
	await call('navigate', {projectId, action: 'back'});
	await expect
		.poll(async () => {
			const result = await call('get', {projectId});
			return result.ok ? result.value?.url : null;
		})
		.toBe(`${origin}/a`);
	const back = await call('get', {projectId});
	expect(back).toMatchObject({
		ok: true,
		value: {canGoForward: true, canGoBack: false},
	});
	await call('navigate', {projectId, action: 'forward'});
	await expect
		.poll(async () => {
			const result = await call('get', {projectId});
			return result.ok ? result.value?.url : null;
		})
		.toBe(`${origin}/b`);
	expect(await call('navigate', {projectId, action: 'reload'})).toMatchObject({
		ok: true,
	});
});

const viewBounds = () =>
	app.evaluate(({BrowserWindow, WebContentsView}) => {
		const window = BrowserWindow.getAllWindows()[0];
		const view = window.contentView.children.find(
			child => child instanceof WebContentsView,
		);
		return view instanceof WebContentsView
			? {
					...view.getBounds(),
					visible: view.getVisible(),
					url: view.webContents.getURL(),
				}
			: null;
	});

async function openBrowserTab() {
	await openWorkbenchTab(page, 'browser');
	await expect(page.getByRole('textbox', {name: 'address'})).toBeVisible();
}

test('BRW-03 a public address in the bar stops, asks, and opens after the user turns the setting on', async () => {
	await openBrowserTab();
	await page.getByRole('textbox', {name: 'address'}).fill(publicUrl('/a'));
	await page.getByRole('button', {name: 'go', exact: true}).click();
	const notice = page.getByRole('alert').filter({hasText: 'public site'});
	await expect(notice).toContainText(`${PUBLIC_HOST}:${port}`);
	expect(await viewBounds()).toBeNull();
	await notice
		.getByRole('button', {name: 'turn on public sites and open it'})
		.click();
	await page.getByRole('button', {name: 'browser options'}).click();
	await expect(
		page.getByRole('checkbox', {name: 'allow public sites'}),
	).toBeChecked();
	await expect(
		page.getByRole('status').filter({hasText: 'not secure'}),
	).toContainText(`${PUBLIC_HOST}:${port}`);
});

test('BRW-02 closing the browser tab destroys its page, so nothing keeps running', async () => {
	await call('open', {projectId, url: `${origin}/ticker`});
	await expect
		.poll(() => served.filter(line => line.endsWith('/tick')).length)
		.toBeGreaterThan(2);
	const pages = () =>
		app.evaluate(
			({webContents}) =>
				webContents
					.getAllWebContents()
					.filter(contents => contents.getURL().includes('/ticker')).length,
		);
	expect(await pages()).toBe(1);
	await call('tab', {projectId, id: 'browser', action: 'close'});
	await expect.poll(pages).toBe(0);
	const ticks = () => served.filter(line => line.endsWith('/tick')).length;
	const after = ticks();
	await new Promise(resolve => setTimeout(resolve, 600));
	expect(ticks()).toBe(after);
});

test('BRW-02 plain words in the address bar say it is not a web address', async () => {
	await openBrowserTab();
	await page.getByRole('textbox', {name: 'address'}).fill('hello world');
	await page.getByRole('button', {name: 'go', exact: true}).click();
	await expect(page.getByRole('alert')).toContainText(
		'not a web address, and searching is not supported',
	);
});

const loadingStatus = async () => {
	const result = await call('get', {projectId});
	return result.ok ? result.value?.status : null;
};

const runInView = (prefix: string, code: string) =>
	app.evaluate(
		({webContents}, args) => {
			const contents = webContents
				.getAllWebContents()
				.find(candidate => candidate.getURL().startsWith(args.prefix));
			return contents?.executeJavaScript(args.code, true);
		},
		{prefix, code},
	);

test('BRW-07 SEC-10 camera, location, notifications, popups and the file system pickers are denied without asking', async () => {
	await call('open', {projectId, url: `${origin}/a`});
	const verdicts = JSON.parse(
		(await runInView(
			origin,
			`(async () => {
				const r = {};
				r.popup = window.open('${origin}/b') === null;
				r.notification = await Notification.requestPermission();
				r.geolocation = await new Promise(done =>
					navigator.geolocation.getCurrentPosition(
						() => done('granted'),
						error => done('code' + error.code),
					),
				);
				r.media = await navigator.mediaDevices
					.getUserMedia({video: true})
					.then(() => 'granted', error => error.name);
				r.states = await Promise.all(
					['camera', 'microphone', 'geolocation', 'notifications'].map(
						name =>
							navigator.permissions
								.query({name})
								.then(result => result.state),
					),
				);
				r.pickers = [
					typeof window.showOpenFilePicker,
					typeof window.showSaveFilePicker,
					typeof window.showDirectoryPicker,
				];
				return JSON.stringify(r);
			})()`,
		)) as string,
	);
	expect(verdicts).toMatchObject({
		popup: true,
		notification: 'denied',
		geolocation: 'code1',
		states: ['denied', 'denied', 'denied', 'denied'],
	});
	expect(['NotAllowedError', 'NotFoundError']).toContain(verdicts.media);
	expect(verdicts.pickers).toEqual(['undefined', 'undefined', 'undefined']);
	expect(await call('get', {projectId})).toMatchObject({
		ok: true,
		value: {blocked: {reason: 'popup'}},
	});
	const views = await app.evaluate(
		({webContents}) => webContents.getAllWebContents().length,
	);
	expect(views).toBe(2);
});

test('BRW-07 an external protocol link is refused and never handed to the system', async () => {
	await app.evaluate(({shell}) => {
		const state = globalThis as unknown as {external: string[]};
		state.external = [];
		shell.openExternal = async url => {
			state.external.push(url);
		};
	});
	await call('open', {projectId, url: `${origin}/mailto`});
	await runInView(origin, "document.getElementById('m').click()");
	await expect
		.poll(async () => {
			const result = await call('get', {projectId});
			return result.ok ? result.value?.blocked?.reason : null;
		})
		.toBe('scheme');
	const handed = await app.evaluate(
		() => (globalThis as unknown as {external: string[]}).external,
	);
	expect(handed).toEqual([]);
});

const downloadList = async () => {
	const result = await call('get', {projectId});
	return result.ok ? (result.value?.downloads ?? []) : [];
};

test('BRW-06 a download asks where to save, is listed, and finishes where the user chose', async () => {
	test.skip(
		process.platform === 'win32',
		'the native save dialog blocks the Windows CI run even with a save path set; cause not yet understood',
	);
	const target = path.join(work, 'chosen', 'report.txt');
	await call('open', {projectId, url: `${origin}/downloads`});
	await expect.poll(loadingStatus).toBe('ready');
	await app.evaluate(
		({session}, args) => {
			const state = globalThis as unknown as {asked: unknown};
			session
				.fromPartition(args.partition)
				.on('will-download', (_event, item) => {
					state.asked = item.getSaveDialogOptions();
					item.setSavePath(args.target);
				});
		},
		{partition: `persist:browser-${projectId}`, target},
	);
	await runInView(origin, "document.getElementById('ok').click()");
	await expect
		.poll(async () => (await downloadList()).map(entry => entry.state))
		.toEqual(['done']);
	const [listed] = await downloadList();
	expect(listed.name).toMatch(/report\.txt$/);
	expect(listed.name).not.toMatch(/[\\/]/);
	expect(readFileSync(target, 'utf8')).toBe('hello download');
	const asked = await app.evaluate(
		() =>
			(globalThis as unknown as {asked: {defaultPath: string}}).asked
				.defaultPath,
	);
	const downloads = await app.evaluate(({app}) => app.getPath('downloads'));
	expect(asked).toBe(path.join(downloads, listed.name));
});

const cookiesIn = (partition: string) =>
	app.evaluate(
		({session}, name) =>
			session
				.fromPartition(name)
				.cookies.get({})
				.then(list => list.map(cookie => cookie.name)),
		partition,
	);

const setProfile = (profile: string) =>
	call('setProfile', {projectId, profile});

test('BRW-08 clearing a profile removes its cookies and closes the page that was using them', async () => {
	const own = `persist:browser-${projectId}`;
	await call('open', {projectId, url: `${origin}/cookie`});
	expect(await cookiesIn(own)).toEqual(['sid']);
	const cleared = await call('clearData', {projectId, profile: 'project'});
	expect(cleared).toMatchObject({
		ok: true,
		value: {status: 'closed', url: null, canGoBack: false},
	});
	expect(await cookiesIn(own)).toEqual([]);
});

test('BRW-05 incognito keeps nothing on disk and is wiped when the page closes', async () => {
	await setProfile('incognito');
	await call('open', {projectId, url: `${origin}/cookie`});
	const incognito = `browser-incognito-${projectId}`;
	expect(await cookiesIn(incognito)).toEqual(['sid']);
	const storage = await app.evaluate(
		({session}, name) => session.fromPartition(name).storagePath ?? null,
		incognito,
	);
	expect(storage).toBeNull();
	await call('close', {projectId});
	await expect.poll(() => cookiesIn(incognito)).toEqual([]);
});

test('BRW-09 SEC-16 the page opens in the system browser only after the user confirms its exact address', async () => {
	await app.evaluate(({dialog, shell}) => {
		const state = globalThis as unknown as {
			external: string[];
			asked: string[];
			answer: number;
		};
		state.external = [];
		state.asked = [];
		state.answer = 1;
		dialog.showMessageBox = (async (...args: unknown[]) => {
			const options = args[args.length - 1] as {detail: string};
			state.asked.push(options.detail);
			return {response: state.answer, checkboxChecked: false};
		}) as unknown as typeof dialog.showMessageBox;
		shell.openExternal = async url => {
			state.external.push(url);
		};
	});
	expect(await call('openExternal', {projectId})).toMatchObject({
		ok: false,
		error: {code: 'UNAVAILABLE'},
	});
	await call('open', {projectId, url: `${origin}/a`});
	expect(await call('openExternal', {projectId})).toMatchObject({
		ok: true,
		value: {opened: true},
	});
	await app.evaluate(() => {
		(globalThis as unknown as {answer: number}).answer = 0;
	});
	expect(await call('openExternal', {projectId})).toMatchObject({
		ok: true,
		value: {opened: false},
	});
	const seen = await app.evaluate(
		() => globalThis as unknown as {external: string[]; asked: string[]},
	);
	expect(seen.asked).toEqual([`${origin}/a`, `${origin}/a`]);
	expect(seen.external).toEqual([`${origin}/a`]);
});
