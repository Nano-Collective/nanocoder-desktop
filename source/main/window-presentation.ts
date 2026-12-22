import type {DesktopSettings} from '@/shared/ipc';

export const E2E_HIDDEN_SWITCH = '--nanocoder-e2e-hidden';

// Below about 560px the header actions leave the window.
export const MIN_WINDOW_WIDTH = 640;

export function initialWindowSize(workArea: {width: number; height: number}) {
	return {
		width: Math.max(MIN_WINDOW_WIDTH, Math.min(1400, workArea.width - 32)),
		height: Math.min(916, workArea.height - 32),
	};
}

export function windowControls(
	platform: NodeJS.Platform,
	theme: DesktopSettings['theme'],
	systemDark: boolean,
) {
	if (platform === 'darwin') {
		return {
			titleBarStyle: 'hiddenInset',
			vibrancy: 'sidebar',
			visualEffectState: 'active',
			backgroundColor: '#00000000',
			titleBarOverlay: true,
			trafficLightPosition: {x: 16, y: 16},
		} as const;
	}
	const dark = theme === 'system' ? systemDark : theme === 'dark';
	return {
		titleBarStyle: 'hidden',
		autoHideMenuBar: true,
		titleBarOverlay: {
			height: 46,
			// On Linux a fully transparent background can fall back to the system colour.
			color: platform === 'linux' ? '#01000000' : '#00000000',
			symbolColor: dark ? '#e6e6e6' : '#0a0a0a',
		},
	} as const;
}

export function hiddenTestWindows(
	isPackaged: boolean,
	args: readonly string[],
) {
	return !isPackaged && args.includes(E2E_HIDDEN_SWITCH);
}

interface NativeWindow {
	isMinimized(): boolean;
	restore(): void;
	show(): void;
	focus(): void;
}

export function presentWindow(window: NativeWindow, hidden: boolean): void {
	if (hidden) return;
	if (window.isMinimized()) window.restore();
	window.show();
	window.focus();
}

export function createWindowRecovery(options: {
	load(): Promise<void>;
	stopped(): boolean;
	smokeTest: boolean;
	hidden: boolean;
	askRetry(): Promise<boolean>;
	quit(): void;
}) {
	let attempt = 0;
	let retried = false;
	let asking = false;

	async function load(): Promise<void> {
		if (options.stopped()) return;
		const current = ++attempt;
		try {
			await options.load();
		} catch (error) {
			// Electron aborts an unfinished load when the user reloads the page.
			if (
				!options.smokeTest &&
				error instanceof Error &&
				(('code' in error && error.code === 'ERR_ABORTED') ||
					('errno' in error && error.errno === -3))
			)
				return;
			// A renderer crash can reject an earlier navigation after its replacement starts.
			if (current === attempt) await recover();
		}
	}

	async function recover(): Promise<void> {
		if (asking || options.stopped()) return;
		++attempt;
		if (options.smokeTest) return options.quit();
		if (!retried) {
			retried = true;
			return load();
		}
		if (options.hidden) return options.quit();
		asking = true;
		const retry = await options.askRetry().catch(() => false);
		asking = false;
		if (options.stopped()) return;
		if (retry) return load();
		options.quit();
	}

	return {load, rendererGone: recover};
}
