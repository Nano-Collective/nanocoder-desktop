import {useSyncExternalStore} from 'react';
import type {EditableImage} from '@/renderer/attachments';
import {
	MAX_IMAGE_DATA,
	MAX_PROMPT_IMAGES,
	type PromptAttachment,
} from '@/shared/ipc';

type ImageData = {data: string; mimeType: string};
const files = new WeakMap<EditableImage, Promise<ImageData | null>>();
const sent = new Map<string, string>();
const listeners = new Set<() => void>();

export function isPicture(item: PromptAttachment): item is EditableImage {
	return (
		item.kind === 'image' ||
		(item.kind === 'file' &&
			/\.(png|jpe?g|webp|gif|bmp|avif|ico)$/i.test(item.path))
	);
}

export function draftPicture(image: EditableImage, projectId: string) {
	if (image.kind === 'image') return Promise.resolve(image);
	let pending = files.get(image);
	if (!pending) {
		pending = window.desktop.files
			.preview({projectId, path: image.path})
			.then(result =>
				result.ok &&
				result.value.kind === 'image' &&
				result.value.data.length <= MAX_IMAGE_DATA
					? {data: result.value.data, mimeType: result.value.mime}
					: null,
			)
			.catch(() => null);
		files.set(image, pending);
	}
	return pending;
}

export async function rememberPicture(image: EditableImage, projectId: string) {
	const picture = await draftPicture(image, projectId);
	if (!picture || picture.data.length > MAX_IMAGE_DATA) return;
	const bytes = new TextEncoder().encode(picture.data);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const id = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
	sent.delete(id);
	sent.set(id, `data:${picture.mimeType};base64,${picture.data}`);
	if (sent.size > 2 * MAX_PROMPT_IMAGES) {
		const oldest = sent.keys().next().value;
		if (oldest) sent.delete(oldest);
	}
	for (const notify of listeners) notify();
}

function subscribe(notify: () => void) {
	listeners.add(notify);
	return () => listeners.delete(notify);
}

export function useSentPicture(digest?: string) {
	return useSyncExternalStore(
		subscribe,
		() => (digest ? sent.get(digest) : undefined),
		() => undefined,
	);
}
