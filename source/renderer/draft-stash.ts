import {compactText} from '@/renderer/passage-citation';

export type StashShortcutAction =
	| 'ignore'
	| 'stash'
	| 'restore-single'
	| 'open-menu'
	| 'refuse-limit'
	| 'noop';

export interface StashShortcutEvent {
	key: string;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	repeat?: boolean;
	isComposing?: boolean;
	keyCode?: number;
}

export interface StashRouteInput {
	modalOpen: boolean;
	editable: boolean;
	blockedTarget: boolean;
	draft: string;
	stashCount: number;
	maxStashLength: number;
}

const menuPreviewLength = 60;
const blockedSelector =
	'.terminal-panel, .find-bar, [data-stash-ignore="true"]';
const fieldSelector = 'input, textarea, [contenteditable]';

interface ElementLike {
	closest(selectors: string): ElementLike | null;
	getAttribute(name: string): string | null;
}

// Either modifier matches on every platform, so the platform argument is unused.
export function isStashShortcut(
	event: StashShortcutEvent,
	_platform?: string,
): boolean {
	if (event.repeat || event.isComposing || event.keyCode === 229) return false;
	return (
		(event.metaKey || event.ctrlKey) &&
		!event.altKey &&
		!event.shiftKey &&
		event.key.toLowerCase() === 's'
	);
}

export function routeStashShortcut(
	input: StashRouteInput,
): StashShortcutAction {
	if (input.modalOpen || !input.editable || input.blockedTarget)
		return 'ignore';
	if (input.draft.trim() !== '')
		return input.draft.length > input.maxStashLength ? 'refuse-limit' : 'stash';
	if (input.stashCount <= 0) return 'noop';
	return input.stashCount === 1 ? 'restore-single' : 'open-menu';
}

// A target without closest(), such as a plain object, is never blocked.
export function isBlockedStashTarget(target: EventTarget | null): boolean {
	if (!isElementLike(target)) return false;
	if (target.closest(blockedSelector)) return true;
	const field = target.closest(fieldSelector);
	return field !== null && field.getAttribute('data-composer-input') !== 'true';
}

export function formatStashMenuLabel(preview: string, index: number): string {
	const text = compactText(preview, menuPreviewLength);
	return `draft ${index + 1} · ${text === '' ? 'empty draft' : text}`;
}

export interface DraftActionGuard {
	isBusy(scope: string): boolean;
	run<T>(scope: string, work: () => Promise<T>): Promise<T> | null;
}

// Single synchronous gate shared by every operation that consumes or replaces
// the active thread's composer draft (send, queue, stash and restore).
export function createDraftActionGuard(): DraftActionGuard {
	const busyScopes = new Set<string>();
	return {
		isBusy(scope: string): boolean {
			return busyScopes.has(scope);
		},
		run<T>(scope: string, work: () => Promise<T>): Promise<T> | null {
			if (busyScopes.has(scope)) return null;
			busyScopes.add(scope);
			let pending: Promise<T>;
			try {
				pending = work();
			} catch (error) {
				busyScopes.delete(scope);
				throw error;
			}
			return pending.finally(() => {
				busyScopes.delete(scope);
			});
		},
	};
}

function isElementLike(
	target: EventTarget | null,
): target is EventTarget & ElementLike {
	return (
		!!target && 'closest' in target && typeof target.closest === 'function'
	);
}
