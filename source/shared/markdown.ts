import {findLocalUrls} from '@/shared/local-url';

// Shared allow-list and localhost URL transform used by both AgentMarkdown
// rendering in the renderer and citation verification in main.
export const MARKDOWN_ALLOWED_ELEMENTS = [
	'p',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'blockquote',
	'ul',
	'ol',
	'li',
	'pre',
	'code',
	'strong',
	'em',
	'del',
	'hr',
	'br',
	'a',
	'img',
	'input',
	'table',
	'thead',
	'tbody',
	'tr',
	'th',
	'td',
] as const;

// Only a link that is entirely one localhost address survives; everything else stays text.
export function localHref(href: string): string | null {
	const matches = findLocalUrls(href);
	return matches.length === 1 &&
		matches[0].start === 0 &&
		matches[0].end === href.length
		? matches[0].url
		: null;
}
