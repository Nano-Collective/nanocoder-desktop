export interface Citation {
	text: string;
	comment: string;
	source: {scope: string; row: string; offset: number; length: number};
}

export interface CitationSpan {
	start: number;
	end: number;
	citation: Citation;
}

export type CitationDraft = {value: string; spans: CitationSpan[]};

export const citationText = ({text, comment}: Citation) =>
	`“${text}”${comment ? `: ${comment}` : ''}`;

function label({text, comment}: Citation) {
	const value = (comment || text).replace(/\s+/g, ' ');
	const characters = Array.from(value);
	return `❝ ${characters.length > 37 ? `${characters.slice(0, 36).join('').trimEnd()}…` : value} ✎`;
}

export function insertCitation(text: string, at: number, citation: Citation) {
	const before = text.slice(0, at);
	const after = text.slice(at);
	return `${before}${/\S$/.test(before) ? ' ' : ''}${citationText(citation)}${/^\S/.test(after) ? ' ' : ''}${after}`;
}

export function citationDraft(
	text: string,
	saved: readonly Citation[],
): CitationDraft {
	const spans: CitationSpan[] = [];
	if (!text.includes('“') || !saved.length) return {value: text, spans};
	const known = new Map(saved.map(item => [citationText(item), item]));
	const keys = [...known.keys()].sort((a, b) => b.length - a.length);
	let value = '';
	let last = 0;
	for (
		let offset = text.indexOf('“');
		offset >= 0;
		offset = text.indexOf('“', offset + 1)
	) {
		const key = keys.find(part => text.startsWith(part, offset));
		if (!key) continue;
		const citation = known.get(key);
		if (!citation) continue;
		value += text.slice(last, offset);
		const start = value.length;
		value += label(citation);
		spans.push({start, end: value.length, citation});
		last = offset + key.length;
		offset = last - 1;
	}
	return {value: value + text.slice(last), spans};
}

export function citationSlice(
	{value, spans}: CitationDraft,
	from: number,
	to: number,
) {
	let result = '';
	let offset = from;
	for (const {start, end, citation} of spans) {
		if (start >= to || end <= from) continue;
		result += value.slice(offset, start);
		if (start >= from && end <= to) result += citationText(citation);
		offset = end;
	}
	return result + value.slice(offset, to);
}

export function editCitationDraft(
	draft: CitationDraft,
	next: string,
	caret = next.length,
) {
	if (!draft.spans.length) return next;
	const {value} = draft;
	let left = 0;
	while (left < caret && value[left] === next[left]) left++;
	let right = 0;
	while (
		right < Math.min(value.length, next.length) - left &&
		value.at(-1 - right) === next.at(-1 - right)
	)
		right++;
	return (
		citationSlice(draft, 0, left) +
		next.slice(left, next.length - right) +
		citationSlice(draft, value.length - right, value.length)
	);
}
