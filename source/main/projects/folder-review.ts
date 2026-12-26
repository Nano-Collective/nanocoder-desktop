import {join} from 'node:path';
import {
	BrowserWindow,
	nativeTheme,
	type Session,
	screen,
	session,
} from 'electron';
import {z} from 'zod';
import {registerHandler} from '@/main/ipc/register';
import html from '@/renderer/folder-trust.html?raw';
import styles from '@/renderer/styles/folder-trust.css?raw';
import tokens from '@/renderer/styles/tokens.css?raw';
import {FOLDER_TRUST, type FolderReview} from '@/shared/folder-trust';
import type {DesktopSettings} from '@/shared/ipc';

const origin = 'app://folder-trust';
const url = `${origin}/index.html`;
const response = z.union([
	z.strictObject({height: z.number().int().positive()}),
	z.strictObject({answer: z.enum(['cancel', 'trust'])}),
]);

let partition: Session | undefined;

function reviewSession() {
	if (partition) return partition;
	const isolated = session.fromPartition('folder-trust', {cache: false});
	isolated.setPermissionRequestHandler((_view, _permission, done) =>
		done(false),
	);
	isolated.setPermissionCheckHandler(() => false);
	isolated.protocol.handle('app', request => {
		if (request.url === `${origin}/styles.css`)
			return new Response(`${tokens}\n${styles}`, {
				headers: {'Content-Type': 'text/css'},
			});
		if (request.url !== url) return new Response(null, {status: 404});
		return new Response(html, {
			headers: {
				'Content-Type': 'text/html; charset=utf-8',
				'Content-Security-Policy':
					"default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
			},
		});
	});
	partition = isolated;
	return isolated;
}

export async function showFolderReview(
	parent: BrowserWindow,
	details: FolderReview,
	theme: DesktopSettings['theme'],
	signal: AbortSignal,
): Promise<boolean | undefined> {
	if (signal.aborted || parent.isDestroyed()) return false;
	if (!parent.isVisible()) return undefined;
	const light =
		theme === 'system' ? !nativeTheme.shouldUseDarkColors : theme === 'light';
	const {workAreaSize} = screen.getDisplayMatching(parent.getBounds());
	const width = Math.min(532, workAreaSize.width - 24);
	const maxHeight = Math.min(680, workAreaSize.height - 40);
	let child: BrowserWindow;
	try {
		child = new BrowserWindow({
			parent,
			modal: true,
			show: false,
			frame: false,
			resizable: false,
			fullscreenable: false,
			minimizable: false,
			skipTaskbar: true,
			width,
			height: Math.min(380, maxHeight),
			backgroundColor: light ? '#ffffff' : '#262626',
			webPreferences: {
				session: reviewSession(),
				preload: join(import.meta.dirname, '../preload/folder-trust.cjs'),
				sandbox: true,
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				devTools: false,
			},
		});
	} catch {
		return undefined;
	}
	const contents = child.webContents;
	return new Promise(resolve => {
		let shown = false;
		let finished = false;
		const finish = (answer: boolean | undefined) => {
			if (finished) return;
			finished = true;
			clearTimeout(startup);
			signal.removeEventListener('abort', cancel);
			parent.off('closed', cancel);
			if (!child.isDestroyed()) child.destroy();
			resolve(answer);
		};
		const cancel = () => finish(false);
		const unavailable = () => finish(shown ? false : undefined);
		const startup = setTimeout(unavailable, 8000);
		signal.addEventListener('abort', cancel, {once: true});
		parent.once('closed', cancel);
		child.once('closed', cancel);
		child.setMenu(null);
		contents.once('render-process-gone', cancel);
		contents.once('preload-error', unavailable);
		contents.on('will-frame-navigate', event => event.preventDefault());
		contents.on('will-redirect', event => event.preventDefault());
		contents.setWindowOpenHandler(() => ({action: 'deny'}));
		void child
			.loadURL(url)
			.then(() => {
				if (finished || contents.getURL() !== url) return cancel();
				contents.once('did-start-navigation', cancel);
				registerHandler(
					FOLDER_TRUST.respond,
					response,
					request => {
						if (
							finished ||
							signal.aborted ||
							parent.isDestroyed() ||
							contents.getURL() !== url
						)
							return cancel();
						if ('height' in request) {
							child.setContentSize(width, Math.min(request.height, maxHeight));
							if (!shown) {
								clearTimeout(startup);
								shown = true;
								child.show();
								contents.focus();
							}
							return;
						}
						finish(
							request.answer === 'trust' &&
								shown &&
								child.isVisible() &&
								child.isFocused(),
						);
					},
					[origin],
					contents.mainFrame.ipc,
				);
				contents.send(FOLDER_TRUST.present, details, light);
			})
			.catch(unavailable);
	});
}
