import {findLocalUrls} from '@/shared/local-url';

// Shared allow-list, localhost URL transform and block splitter used by both
// AgentMarkdown rendering in the renderer and citation verification in main.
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

const fenceOpen = /^ {0,3}(`{3,}|~{3,})/;
const fenceClose = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:\r\n|\r|\n)?$/;
const listItemStart = /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|\r?\n?$)/;

export function matchFenceOpen(line: string): string | null {
	return fenceOpen.exec(line)?.[1] ?? null;
}

export function isFenceClose(line: string, fence: string): boolean {
	const closing = fenceClose.exec(line);
	return (
		closing !== null &&
		closing[1][0] === fence[0] &&
		closing[1].length >= fence.length
	);
}

// Checks for constructs whose meaning spans blocks: CommonMark link reference
// definitions (including multiline, escaped-bracket or blockquote-nested labels),
// GFM footnotes and line-start HTML. Linear in input length.
function hasCrossBlockSyntax(text: string): boolean {
	if (/\[\^|^[ \t]{0,3}</m.test(text)) return true;
	const lines = text.split(/\r?\n/);
	let inLabel = false;
	for (const rawLine of lines) {
		const line = rawLine.replace(/^(?: {0,3}>[ \t]?)+/, '');
		if (line.trim() === '') {
			inLabel = false;
			continue;
		}
		let start = 0;
		if (!inLabel) {
			const match = /^ {0,3}\[/.exec(line);
			if (!match) continue;
			inLabel = true;
			start = match[0].length;
		}
		for (let i = start; i < line.length; i++) {
			const ch = line[i];
			if (ch === '\\') {
				i++;
				continue;
			}
			if (ch === '[') {
				inLabel = false;
				break;
			}
			if (ch === ']') {
				if (line[i + 1] === ':') return true;
				inLabel = false;
				break;
			}
		}
	}
	return false;
}

// Splits at a blank line only when the next line starts a new top-level block,
// so each part parses as it would inside the whole text. Text that can refer
// across blocks (link definitions, footnotes, HTML) stays in one block.
export function splitMarkdownBlocks(text: string): string[] {
	if (hasCrossBlockSyntax(text)) return [text];
	const blocks: string[] = [];
	let block = '';
	let content = false;
	let fence: string | null = null;
	let afterBlank = false;
	for (const line of text.split(/(?<=\n)/)) {
		const blank = line.trim() === '';
		if (
			afterBlank &&
			fence === null &&
			content &&
			!blank &&
			!/^\s/.test(line) &&
			!listItemStart.test(line)
		) {
			blocks.push(block);
			block = '';
			content = false;
		}
		block += line;
		content ||= !blank;
		if (fence === null) {
			fence = matchFenceOpen(line);
		} else if (isFenceClose(line, fence)) {
			fence = null;
		}
		afterBlank = blank;
	}
	blocks.push(block);
	return blocks;
}

// Only a link that is entirely one localhost address survives; everything else stays text.
export function localHref(href: string): string | null {
	const matches = findLocalUrls(href);
	return matches.length === 1 &&
		matches[0].start === 0 &&
		matches[0].end === href.length
		? matches[0].url
		: null;
}
