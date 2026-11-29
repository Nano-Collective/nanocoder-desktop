export const CITE_ROW_ATTR = 'data-cite-row-key';
export const CITE_IGNORE_SELECTOR =
	'.stream-message-actions, .stream-reported, .stream-code-copy, .stream-copy, .stream-local-link, button, a, input, textarea, select, summary, [role="button"]';

// Structural stand-ins for the DOM types, so the rules run in plain Node tests.
export interface NodeLike {
	readonly parentElement: ElementLike | null;
}

export interface ElementLike extends NodeLike {
	getAttribute(name: string): string | null;
	closest(selectors: string): ElementLike | null;
	querySelectorAll?(selectors: string): Iterable<ElementLike>;
}

export interface RangeLike {
	readonly startContainer: NodeLike;
	readonly endContainer: NodeLike;
	readonly commonAncestorContainer?: NodeLike;
	intersectsNode?(node: NodeLike): boolean;
}

export interface SelectionLike {
	readonly rangeCount: number;
	readonly isCollapsed: boolean;
	getRangeAt(index: number): RangeLike;
	toString(): string;
}

export interface AssistantSelection {
	rowKey: string;
	quote: string;
	overLimit: boolean;
}

export interface CitationDraftInput {
	quote: string;
	comment?: string;
	existingCount: number;
	maxQuoteLength: number;
	maxCommentLength: number;
	maxCitations: number;
}

const quotePreviewLength = 60;
const commentPreviewLength = 40;

// The quote is the selected text as it is. Only a selection inside one row counts.
export function resolveAssistantSelection(
	selection: SelectionLike | null,
	maxQuoteLength: number,
): AssistantSelection | null {
	if (!selection || selection.isCollapsed || selection.rangeCount !== 1)
		return null;
	const quote = selection.toString();
	if (quote.trim() === '') return null;
	const range = selection.getRangeAt(0);
	const start = citableRow(range.startContainer);
	const end = citableRow(range.endContainer);
	if (!start || !end || start.element !== end.element) return null;
	if (
		range.commonAncestorContainer &&
		inIgnoredControl(range.commonAncestorContainer)
	)
		return null;
	if (intersectsIgnoredDescendant(range, start.element)) return null;
	return {rowKey: start.key, quote, overLimit: quote.length > maxQuoteLength};
}

export function validateCitationDraft(
	input: CitationDraftInput,
): string | null {
	if (input.quote.trim() === '') return 'select some text to cite';
	if (input.quote.length > input.maxQuoteLength)
		return `passage is over ${limitLabel(input.maxQuoteLength)} characters · select less to cite`;
	if (input.comment !== undefined && /[\r\n]/u.test(input.comment))
		return 'comment must be a single line';
	if ((input.comment?.length ?? 0) > input.maxCommentLength)
		return `comment is over ${limitLabel(input.maxCommentLength)} characters · shorten it`;
	if (input.existingCount >= input.maxCitations)
		return `citation limit reached: ${limitLabel(input.maxCitations)} per draft`;
	return null;
}

// A short preview for the composer chip. The full text stays in the citation.
export function citationChipLabel(quote: string, comment?: string): string {
	const label = `cite: “${compactText(quote, quotePreviewLength)}”`;
	const note = compactText(comment ?? '', commentPreviewLength);
	return note === '' ? label : `${label} · ${note}`;
}

interface CitableRow {
	element: ElementLike;
	key: string;
}

// A control or metadata container anywhere above the endpoint refuses it.
function citableRow(node: NodeLike): CitableRow | null {
	const element = isElementLike(node) ? node : node.parentElement;
	if (!element || element.closest(CITE_IGNORE_SELECTOR)) return null;
	const row = element.closest(`[${CITE_ROW_ATTR}]`);
	const key = row?.getAttribute(CITE_ROW_ATTR);
	return row && key ? {element: row, key} : null;
}

function inIgnoredControl(node: NodeLike): boolean {
	const element = isElementLike(node) ? node : node.parentElement;
	return Boolean(element?.closest(CITE_IGNORE_SELECTOR));
}

function intersectsIgnoredDescendant(
	range: RangeLike,
	row: ElementLike,
): boolean {
	if (
		typeof range.intersectsNode !== 'function' ||
		typeof row.querySelectorAll !== 'function'
	)
		return false;
	for (const ignored of row.querySelectorAll(CITE_IGNORE_SELECTOR)) {
		if (range.intersectsNode(ignored)) return true;
	}
	return false;
}

// Text nodes have no closest(), so their element is the parent.
function isElementLike(node: NodeLike): node is ElementLike {
	return typeof (node as Partial<ElementLike>).closest === 'function';
}

function limitLabel(limit: number): string {
	return limit.toLocaleString('en-US');
}

// Collapses whitespace and cuts by characters, so an emoji is never split.
export function compactText(text: string, limit: number): string {
	const collapsed = text.replace(/\s+/gu, ' ').trim();
	const characters = Array.from(collapsed);
	if (characters.length <= limit) return collapsed;
	return `${characters
		.slice(0, limit - 1)
		.join('')
		.trimEnd()}…`;
}
