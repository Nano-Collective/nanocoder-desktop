import {isValidElement, type ReactNode} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
	localHref,
	MARKDOWN_ALLOWED_ELEMENTS,
	splitMarkdownBlocks,
} from '@/shared/markdown';

const allowedElements = [...MARKDOWN_ALLOWED_ELEMENTS];

const textBoundaries = new Set([
	'p',
	'li',
	'tr',
	'td',
	'th',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'pre',
	'blockquote',
	'br',
	'hr',
]);

function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/gu, ' ').trim();
}

function appendVisibleText(node: ReactNode, parts: string[]): void {
	if (typeof node === 'string') {
		parts.push(node);
	} else if (Array.isArray(node)) {
		for (const child of node) appendVisibleText(child, parts);
	} else if (isValidElement<{children?: ReactNode; alt?: string}>(node)) {
		if (node.type === 'img') {
			parts.push(`[image not loaded: ${node.props.alt || 'image'}]`);
			return;
		}
		const boundary =
			typeof node.type === 'string' && textBoundaries.has(node.type);
		if (boundary) parts.push(' ');
		appendVisibleText(node.props.children, parts);
		if (boundary) parts.push(' ');
	}
}

function projectMarkdownBlock(block: string): string {
	// react-markdown has already decoded text and applied its element policy.
	const tree = Markdown({
		children: block,
		skipHtml: true,
		remarkPlugins: [remarkGfm],
		unwrapDisallowed: true,
		urlTransform: url => localHref(url) ?? '',
		allowedElements,
	});
	const parts: string[] = [];
	appendVisibleText(tree, parts);
	return parts.join('');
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
	return splitMarkdownBlocks(markdown).map(projectMarkdownBlock).join(' ');
}
