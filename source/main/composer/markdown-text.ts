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
	matchesAsync(normalizedTarget: string): Promise<boolean>;
}

// Cache the normalized projection of the exact Markdown blocks the renderer uses.
export function createMarkdownQuoteMatcher(
	markdown: string,
): MarkdownQuoteMatcher {
	let projected: string | undefined;
	return {
		source: markdown,
		async matchesAsync(target) {
			if (!target) return false;
			await new Promise<void>(resolve => setImmediate(resolve));
			projected ??= normalizeWhitespace(projectMarkdownText(markdown));
			return projected.includes(target);
		},
	};
}

// Projects Markdown source through the exact block splitter, react-markdown +
// remark-gfm parser and allow-list that AgentMarkdown uses, yielding only visible rendered text.
export function projectMarkdownText(markdown: string): string {
	return splitMarkdownBlocks(markdown).map(renderMarkdownBlock).join(' ');
}
