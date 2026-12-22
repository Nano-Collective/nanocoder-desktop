export const E2E_HIDDEN_SWITCH = '--nanocoder-e2e-hidden';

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
