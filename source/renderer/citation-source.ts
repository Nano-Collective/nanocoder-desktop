import type {Citation} from '@/renderer/citations';

export type Passage = {citation: Citation; range: Range};

function markdown(node: Node) {
	const element = node instanceof Element ? node : node.parentElement;
	return element?.closest<HTMLElement>('.gate-message-agent .stream-markdown');
}

export function selectedPassage(
	input: HTMLTextAreaElement,
	scope: string,
): Passage | null {
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount !== 1)
		return null;
	const range = selection.getRangeAt(0);
	const body = markdown(range.startContainer);
	const panel = input.closest('.side-chat, .shell-stream');
	const row = body?.closest<HTMLElement>('[data-row-key]')?.dataset.rowKey;
	if (
		!body ||
		!row ||
		!panel?.contains(body) ||
		markdown(range.endContainer) !== body ||
		!body.checkVisibility() ||
		document.querySelector('dialog:modal')
	)
		return null;
	for (const control of body.querySelectorAll(
		'button, input, textarea, [hidden], [aria-hidden="true"]',
	)) {
		if (range.intersectsNode(control)) return null;
	}
	const text = selection.toString();
	if (!text.trim() || !range.getClientRects().length) return null;
	const prefix = document.createRange();
	prefix.selectNodeContents(body);
	prefix.setEnd(range.startContainer, range.startOffset);
	return {
		citation: {
			text,
			comment: '',
			source: {
				scope,
				row,
				offset: prefix.toString().length,
				length: range.toString().length,
			},
		},
		range: range.cloneRange(),
	};
}

export function findPassage({source, text}: Citation) {
	const panel = document
		.querySelector(`[data-citation-scope="${CSS.escape(source.scope)}"]`)
		?.closest('.side-chat, .shell-stream');
	const body = panel?.querySelector(
		`[data-row-key="${CSS.escape(source.row)}"] .stream-markdown`,
	);
	if (!body?.checkVisibility()) return null;
	const nodes = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	let offset = 0;
	let started = false;
	for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
		const end = offset + (node.textContent?.length ?? 0);
		if (!started && source.offset < end) {
			range.setStart(node, source.offset - offset);
			started = true;
		}
		if (started && source.offset + source.length <= end) {
			range.setEnd(node, source.offset + source.length - offset);
			return range.toString().replace(/\s/g, '') === text.replace(/\s/g, '')
				? range
				: null;
		}
		offset = end;
	}
	return null;
}

export function showPassage(range: Range) {
	const rect = range.getBoundingClientRect();
	const scroll = markdown(range.startContainer)?.closest(
		'.side-chat-stream, .shell-stream-scroll',
	);
	if (!scroll) return;
	const viewport = scroll.getBoundingClientRect();
	if (rect.top < viewport.top || rect.bottom > viewport.bottom)
		scroll.scrollBy({top: rect.top - viewport.top - viewport.height / 3});
}
