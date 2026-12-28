import {isPicture} from '@/renderer/attachment-previews';
import {imageName} from '@/renderer/image-canvas';
import {displayName} from '@/shared/files';
import {
	MAX_PROMPT_IMAGES,
	type PromptAttachment,
	type PromptImage,
} from '@/shared/ipc';

export const MAX_ATTACHMENTS = 20;

export type EditableImage = Extract<PromptAttachment, {kind: 'image' | 'file'}>;
export interface AttachmentChip {
	image?: EditableImage;
	id: string;
	label: string;
	page?: {title: string; origin: string; url: string};
}

// Attachments belong to one thread and live only in memory until the next
// prompt carries them (CHAT-16): nothing here is written anywhere.
export type PendingAttachment =
	| PromptAttachment
	| {
			kind: 'browser-page';
			url: string;
			displayTitle: string;
	  };

export type AttachmentStore = Record<string, PendingAttachment[]>;

export function imageLimitReached(items: readonly PendingAttachment[]) {
	return items.filter(isPicture).length >= MAX_PROMPT_IMAGES;
}

// Rebuild the strict page request. Main resolves the title from the live page.
export function promptAttachments(
	items: readonly PendingAttachment[],
): PromptAttachment[] {
	return items.map(item =>
		item.kind === 'browser-page' && 'displayTitle' in item
			? {kind: 'browser-page', url: item.url, expectedTitle: item.displayTitle}
			: item,
	);
}

export const attachmentKey = (projectId: string, threadId: string): string =>
	`${projectId}\u0000${threadId}`;

export function labelFor(item: PendingAttachment): string {
	if (item.kind === 'image')
		return displayName(imageName(item) || item.note || 'Image');
	if (item.kind === 'file') return displayName(item.path);
	if (item.kind === 'browser-page') {
		try {
			const url = new URL(item.url);
			if ('displayTitle' in item && item.displayTitle)
				return `${item.displayTitle} · ${url.origin}`;
			return `page ${url.host}`;
		} catch {
			return 'page';
		}
	}
	return item.startLine === item.endLine
		? `${item.path}:${item.startLine} (comment)`
		: `${item.path}:${item.startLine}-${item.endLine} (comment)`;
}

export function chips(list: readonly PendingAttachment[]): AttachmentChip[] {
	return list.map((item, index) => {
		const label = labelFor(item);
		const chip: AttachmentChip = {id: `${index}:${label}`, label};
		if (isPicture(item)) chip.image = item;
		if (item.kind === 'browser-page') {
			try {
				const origin = new URL(item.url).origin;
				chip.page = {
					title:
						('displayTitle' in item && item.displayTitle) || 'browser page',
					origin,
					url: item.url,
				};
			} catch {}
		}
		return chip;
	});
}

// A file already attached is not attached twice; comments are always separate.
export function addAttachment(
	store: AttachmentStore,
	key: string,
	item: PendingAttachment,
): AttachmentStore {
	const current = store[key] ?? [];
	if (item.kind === 'browser-page') {
		const others = current.filter(other => other.kind !== 'browser-page');
		return others.length >= MAX_ATTACHMENTS
			? store
			: {...store, [key]: [...others, item]};
	}
	if (current.length >= MAX_ATTACHMENTS) return store;
	if (isPicture(item) && imageLimitReached(current)) return store;
	if (
		item.kind === 'file' &&
		current.some(other => other.kind === 'file' && other.path === item.path)
	)
		return store;
	return {...store, [key]: [...current, item]};
}

export function removeAttachment(
	store: AttachmentStore,
	key: string,
	id: string,
): AttachmentStore {
	const current = store[key] ?? [];
	const kept = current.filter(
		(item, index) => `${index}:${labelFor(item)}` !== id,
	);
	if (kept.length === current.length) return store;
	const {[key]: _removed, ...rest} = store;
	return kept.length ? {...rest, [key]: kept} : rest;
}

export function clearAttachments(
	store: AttachmentStore,
	key: string,
): AttachmentStore {
	if (!(key in store)) return store;
	const {[key]: _removed, ...rest} = store;
	return rest;
}

export function clearSentAttachments(
	store: AttachmentStore,
	key: string,
	sent: readonly PendingAttachment[],
): AttachmentStore {
	const current = store[key];
	if (!current || !sent.length) return store;
	const gone = new Set(sent);
	const kept = current.filter(item => !gone.has(item));
	if (kept.length === current.length) return store;
	const {[key]: _removed, ...rest} = store;
	return kept.length ? {...rest, [key]: kept} : rest;
}

// Forgets every thread of a project that has left the desktop, and no other.
export function forgetProjectAttachments(
	store: AttachmentStore,
	projectId: string,
): AttachmentStore {
	const prefix = attachmentKey(projectId, '');
	let next: AttachmentStore | null = null;
	for (const [key, list] of Object.entries(store)) {
		if (key.startsWith(prefix)) {
			if (!next) {
				next = {};
				for (const [keptKey, keptList] of Object.entries(store)) {
					if (keptKey === key) break;
					next[keptKey] = keptList;
				}
			}
		} else if (next) {
			next[key] = list;
		}
	}
	return next ?? store;
}

export function replaceImage(
	store: AttachmentStore,
	key: string,
	original: EditableImage,
	image: PromptImage,
): AttachmentStore {
	const list = store[key];
	const index = list?.indexOf(original) ?? -1;
	if (index < 0) return store;
	const next = list.slice();
	next[index] = image;
	return {...store, [key]: next};
}
