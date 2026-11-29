import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import Markdown, {type Components} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
	localHref,
	MARKDOWN_ALLOWED_ELEMENTS,
	splitMarkdownBlocks,
} from '@/shared/markdown';

const allowedElements = [...MARKDOWN_ALLOWED_ELEMENTS];
const ASYNC_SCAN_CHUNK = 32_768;
const plainMarkdownSyntax = /[\u0000\\`*_~\[\]<>!&]/u;
const plainMarkdownBlockStart =
	/^(?: {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-+*][ \t]|\d{1,9}[.)][ \t]|\|))/m;
const plainMarkdownThematicBreak = /^ {0,3}(?:-{3,}|={3,})[ \t]*$/m;

const textComponents: Components = {
	a: ({children}) => React.createElement('span', null, children),
	img: ({alt}) =>
		React.createElement('span', null, `[image not loaded: ${alt || 'image'}]`),
	input: () => null,
};

function decodeMarkupEntities(text: string): string {
	return text
		.replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) =>
			String.fromCodePoint(Number.parseInt(hex, 16)),
		)
		.replace(/&#([0-9]+);/gu, (_, dec: string) =>
			String.fromCodePoint(Number.parseInt(dec, 10)),
		)
		.replace(/&lt;/gu, '<')
		.replace(/&gt;/gu, '>')
		.replace(/&quot;/gu, '"')
		.replace(/&apos;/gu, "'")
		.replace(/&amp;/gu, '&');
}

function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/gu, ' ').trim();
}

// This conservative subset has no Markdown, HTML or entity syntax, so its
// visible text is exactly its whitespace-collapsed source.
function isPlainMarkdownBlock(text: string): boolean {
	return (
		!plainMarkdownSyntax.test(text) &&
		!plainMarkdownBlockStart.test(text) &&
		!plainMarkdownThematicBreak.test(text)
	);
}

async function plainTextContainsAsync(
	text: string,
	target: string,
): Promise<boolean> {
	let pendingSpace = false;
	let seenText = false;
	let tail = '';
	for (let offset = 0; offset < text.length; offset += ASYNC_SCAN_CHUNK) {
		const raw = text.slice(offset, offset + ASYNC_SCAN_CHUNK);
		let piece = raw.replace(/\s+/gu, ' ');
		if (piece.startsWith(' ')) {
			piece = piece.slice(1);
			pendingSpace ||= seenText;
		}
		if (piece.endsWith(' ')) {
			piece = piece.slice(0, -1);
			pendingSpace = true;
		}
		if (piece.length > 0) {
			const normalized = `${tail}${pendingSpace && seenText ? ' ' : ''}${piece}`;
			if (normalized.includes(target)) return true;
			seenText = true;
			pendingSpace = false;
			tail = target.length > 1 ? normalized.slice(-(target.length - 1)) : '';
		}
		if (offset + ASYNC_SCAN_CHUNK < text.length)
			await new Promise<void>(resolve => setImmediate(resolve));
	}
	return false;
}

function renderMarkdownBlock(block: string): string {
	const html = renderToStaticMarkup(
		React.createElement(
			Markdown,
			{
				skipHtml: true,
				remarkPlugins: [remarkGfm],
				unwrapDisallowed: true,
				urlTransform: url => localHref(url) ?? '',
				allowedElements,
				components: textComponents,
			},
			block,
		),
	);
	const plain = html
		.replace(
			/<\/?(?:p|div|li|tr|td|th|h[1-6]|pre|blockquote|br|hr)\b[^>]*>/giu,
			' ',
		)
		.replace(/<[^>]+>/gu, '');
	return decodeMarkupEntities(plain);
}

export interface MarkdownQuoteMatcher {
	readonly source: string;
	matches(normalizedTarget: string): boolean;
	matchesAsync(normalizedTarget: string): Promise<boolean>;
}

// Cache the normalized projection of the exact Markdown blocks the renderer uses.
export function createMarkdownQuoteMatcher(
	markdown: string,
): MarkdownQuoteMatcher {
	const plain = isPlainMarkdownBlock(markdown);
	let projected: string | undefined;
	const matches = (target: string) => {
		if (!target) return false;
		projected ??= normalizeWhitespace(
			plain ? markdown : projectMarkdownText(markdown),
		);
		return projected.includes(target);
	};
	return {
		source: markdown,
		matches,
		async matchesAsync(target) {
			if (!target) return false;
			if (plain && projected === undefined)
				return plainTextContainsAsync(markdown, target);
			await new Promise<void>(resolve => setImmediate(resolve));
			return matches(target);
		},
	};
}

// Projects Markdown source through the exact block splitter, react-markdown +
// remark-gfm parser and allow-list that AgentMarkdown uses, yielding only visible rendered text.
export function projectMarkdownText(markdown: string): string {
	return splitMarkdownBlocks(markdown).map(renderMarkdownBlock).join(' ');
}
