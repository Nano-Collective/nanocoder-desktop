// Projects CommonMark + GFM Markdown source to the visible plain text that
// AgentMarkdown renders into the DOM, without pulling React into main.

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: '\u00a0',
	ensp: '\u2002',
	emsp: '\u2003',
	thinsp: '\u2009',
	shy: '\u00ad',
	ndash: '\u2013',
	mdash: '\u2014',
	hellip: '\u2026',
	lsquo: '\u2018',
	rsquo: '\u2019',
	ldquo: '\u201c',
	rdquo: '\u201d',
	laquo: '\u00ab',
	raquo: '\u00bb',
	copy: '\u00a9',
	reg: '\u00ae',
	trade: '\u2122',
	times: '\u00d7',
	divide: '\u00f7',
	minus: '\u2212',
	plusmn: '\u00b1',
	deg: '\u00b0',
	micro: '\u00b5',
	middot: '\u00b7',
	bull: '\u2022',
	sect: '\u00a7',
	para: '\u00b6',
	larr: '\u2190',
	uarr: '\u2191',
	rarr: '\u2192',
	darr: '\u2193',
	harr: '\u2194',
	le: '\u2264',
	ge: '\u2265',
	ne: '\u2260',
	approx: '\u2248',
	equiv: '\u2261',
	infin: '\u221e',
	euro: '\u20ac',
	pound: '\u00a3',
	yen: '\u00a5',
	cent: '\u00a2',
	frac12: '\u00bd',
	frac14: '\u00bc',
	frac34: '\u00be',
	check: '\u2713',
	cross: '\u2717',
	lpar: '(',
	rpar: ')',
	lsqb: '[',
	rsqb: ']',
	lbrace: '{',
	rbrace: '}',
	sol: '/',
	bsol: '\\',
	verbar: '|',
	colon: ':',
	semi: ';',
	comma: ',',
	period: '.',
	excl: '!',
	quest: '?',
	num: '#',
	dollar: '$',
	percnt: '%',
	ast: '*',
	plus: '+',
	equals: '=',
	commat: '@',
	lowbar: '_',
	grave: '`',
	tilde: '~',
	Hat: '^',
};

const ASCII_PUNCTUATION = new Set('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~');

function decodeHtmlEntities(text: string): string {
	return text.replace(
		/&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([a-zA-Z][a-zA-Z0-9]{1,31}));/gu,
		(
			match,
			hex: string | undefined,
			dec: string | undefined,
			name: string | undefined,
		) => {
			if (hex !== undefined || dec !== undefined) {
				const value = Number.parseInt(
					hex ?? dec ?? '',
					hex !== undefined ? 16 : 10,
				);
				if (
					!Number.isFinite(value) ||
					value === 0 ||
					value > 0x10ffff ||
					(value >= 0xd800 && value <= 0xdfff)
				)
					return '\ufffd';
				return String.fromCodePoint(value);
			}
			return name !== undefined && Object.hasOwn(NAMED_ENTITIES, name)
				? NAMED_ENTITIES[name]
				: match;
		},
	);
}

function isWordChar(ch: string | undefined): boolean {
	return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

// Strips CommonMark emphasis and GFM strikethrough markers while keeping
// underscores inside identifiers such as foo_bar_baz intact.
function stripEmphasisMarkers(text: string): string {
	let out = '';
	let i = 0;
	while (i < text.length) {
		const ch = text[i];
		if (ch === '~' && text[i + 1] === '~') {
			i += 2;
			continue;
		}
		if (ch === '*') {
			let run = 1;
			while (i + run < text.length && text[i + run] === '*') run++;
			const before = i > 0 ? text[i - 1] : undefined;
			const after = i + run < text.length ? text[i + run] : undefined;
			const isStandalone =
				(before === undefined || /\s/u.test(before)) &&
				(after === undefined || /\s/u.test(after));
			if (isStandalone) out += text.slice(i, i + run);
			i += run;
			continue;
		}
		if (ch === '_') {
			let run = 1;
			while (i + run < text.length && text[i + run] === '_') run++;
			const before = i > 0 ? text[i - 1] : undefined;
			const after = i + run < text.length ? text[i + run] : undefined;
			const intraWord = isWordChar(before) && isWordChar(after);
			const isStandalone =
				(before === undefined || /\s/u.test(before)) &&
				(after === undefined || /\s/u.test(after));
			if (intraWord || isStandalone) out += text.slice(i, i + run);
			i += run;
			continue;
		}
		out += ch;
		i++;
	}
	return out;
}

function findClosingBracket(text: string, openIndex: number): number {
	let depth = 0;
	for (let i = openIndex; i < text.length; i++) {
		const ch = text[i];
		if (ch === '\\') {
			i++;
			continue;
		}
		if (ch === '`') {
			let ticks = 1;
			while (i + ticks < text.length && text[i + ticks] === '`') ticks++;
			const close = text.indexOf('`'.repeat(ticks), i + ticks);
			if (close >= 0) {
				i = close + ticks - 1;
				continue;
			}
		}
		if (ch === '[') depth++;
		else if (ch === ']') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

function findInlineDestinationEnd(text: string, openParen: number): number {
	let depth = 0;
	for (let i = openParen; i < text.length; i++) {
		const ch = text[i];
		if (ch === '\\') {
			i++;
			continue;
		}
		if (ch === '(') depth++;
		else if (ch === ')') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

function projectPlainText(text: string, inTable: boolean): string {
	const tableText = inTable
		? text.replace(/\\\|/gu, '|').replace(/\|/gu, ' ')
		: text;
	const decoded = decodeHtmlEntities(tableText);
	// Unescape backslash-escaped punctuation after protecting them from emphasis stripping.
	let out = '';
	let segment = '';
	for (let i = 0; i < decoded.length; i++) {
		if (
			decoded[i] === '\\' &&
			i + 1 < decoded.length &&
			ASCII_PUNCTUATION.has(decoded[i + 1])
		) {
			out += stripEmphasisMarkers(segment) + decoded[i + 1];
			segment = '';
			i++;
		} else {
			segment += decoded[i];
		}
	}
	if (segment.length > 0) out += stripEmphasisMarkers(segment);
	return out;
}

function projectInline(
	text: string,
	inTable: boolean,
	refLabels: ReadonlySet<string>,
): string {
	let out = '';
	let plain = '';
	const flushPlain = () => {
		if (plain.length > 0) {
			out += projectPlainText(plain, inTable);
			plain = '';
		}
	};
	let i = 0;
	while (i < text.length) {
		const ch = text[i];
		if (
			ch === '\\' &&
			i + 1 < text.length &&
			ASCII_PUNCTUATION.has(text[i + 1])
		) {
			plain += text.slice(i, i + 2);
			i += 2;
			continue;
		}
		if (ch === '`') {
			let ticks = 1;
			while (i + ticks < text.length && text[i + ticks] === '`') ticks++;
			const fence = '`'.repeat(ticks);
			let search = i + ticks;
			let close = -1;
			while (search < text.length) {
				const candidate = text.indexOf(fence, search);
				if (candidate < 0) break;
				const beforeOk = candidate === 0 || text[candidate - 1] !== '`';
				const afterOk =
					candidate + ticks >= text.length || text[candidate + ticks] !== '`';
				if (beforeOk && afterOk) {
					close = candidate;
					break;
				}
				search = candidate + 1;
			}
			if (close >= 0) {
				flushPlain();
				let code = text.slice(i + ticks, close).replace(/\r?\n/gu, ' ');
				if (inTable) code = code.replace(/\\\|/gu, '|');
				if (
					code.length >= 2 &&
					code.startsWith(' ') &&
					code.endsWith(' ') &&
					code.trim().length > 0
				)
					code = code.slice(1, -1);
				out += code;
				i = close + ticks;
				continue;
			}
			plain += fence;
			i += ticks;
			continue;
		}
		if (ch === '<') {
			const autolink =
				/^<((?:https?|mailto):[^\s<>]+|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/iu.exec(
					text.slice(i),
				);
			if (autolink) {
				flushPlain();
				out += autolink[1];
				i += autolink[0].length;
				continue;
			}
		}
		if ((ch === '!' && text[i + 1] === '[') || ch === '[') {
			const isImage = ch === '!';
			const labelStart = isImage ? i + 1 : i;
			const labelEnd = findClosingBracket(text, labelStart);
			if (labelEnd >= 0) {
				const rawLabel = text.slice(labelStart + 1, labelEnd);
				const next = text[labelEnd + 1];
				if (next === '(') {
					const destEnd = findInlineDestinationEnd(text, labelEnd + 1);
					if (destEnd >= 0) {
						flushPlain();
						const renderedLabel = projectInline(rawLabel, inTable, refLabels);
						out += isImage
							? `[image not loaded: ${renderedLabel || 'image'}]`
							: renderedLabel;
						i = destEnd + 1;
						continue;
					}
				} else if (next === '[') {
					const refEnd = findClosingBracket(text, labelEnd + 1);
					if (refEnd >= 0) {
						flushPlain();
						const renderedLabel = projectInline(rawLabel, inTable, refLabels);
						out += isImage
							? `[image not loaded: ${renderedLabel || 'image'}]`
							: renderedLabel;
						i = refEnd + 1;
						continue;
					}
				} else if (refLabels.has(normalizeRefLabel(rawLabel))) {
					flushPlain();
					const renderedLabel = projectInline(rawLabel, inTable, refLabels);
					out += isImage
						? `[image not loaded: ${renderedLabel || 'image'}]`
						: renderedLabel;
					i = labelEnd + 1;
					continue;
				}
			}
		}
		plain += ch;
		i++;
	}
	flushPlain();
	return out;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const TABLE_DELIMITER = /^ {0,3}\|?[\s:-]+(?:\|[\s:-]+)+\|?[ \t]*$/;
const LINK_REF_DEF =
	/^ {0,3}\[([^\]]+)\]:[ \t]*(?:<[^\r\n>]+>|[^\s]+)(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\)))?[ \t]*$/;
const THEMATIC_BREAK =
	/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

function normalizeRefLabel(label: string): string {
	return label.trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function projectMarkdownText(markdown: string): string {
	const lines = markdown.replace(/\r\n?/gu, '\n').split('\n');
	const refLabels = new Set<string>();
	for (const rawLine of lines) {
		const match = LINK_REF_DEF.exec(rawLine);
		if (match) refLabels.add(normalizeRefLabel(match[1]));
	}
	const out: string[] = [];
	let fenceChar: '`' | '~' | null = null;
	let fenceLen = 0;

	for (let index = 0; index < lines.length; index++) {
		const rawLine = lines[index];
		if (fenceChar !== null) {
			const trimmed = rawLine.replace(/^ {0,3}/, '');
			const closeMatch =
				fenceChar === '`'
					? /^(`{3,})[ \t]*$/.exec(trimmed)
					: /^(~{3,})[ \t]*$/.exec(trimmed);
			if (closeMatch && closeMatch[1].length >= fenceLen) {
				fenceChar = null;
				fenceLen = 0;
				continue;
			}
			// Fenced code text stays literal (no entity decoding or escaping).
			out.push(rawLine);
			continue;
		}
		const openMatch = FENCE_OPEN.exec(rawLine);
		if (openMatch) {
			const marker = openMatch[1];
			const rest = rawLine.slice(openMatch[0].length);
			if (marker[0] !== '`' || !rest.includes('`')) {
				fenceChar = marker[0] as '`' | '~';
				fenceLen = marker.length;
				continue;
			}
		}
		if (LINK_REF_DEF.test(rawLine)) continue;
		if (TABLE_DELIMITER.test(rawLine)) continue;
		if (THEMATIC_BREAK.test(rawLine)) continue;
		if (
			SETEXT_UNDERLINE.test(rawLine) &&
			out.length > 0 &&
			out[out.length - 1].trim().length > 0
		)
			continue;

		let line = rawLine.replace(/^(?: {0,3}> ?)+/u, '');
		line = line.replace(/^ {0,3}#{1,6}(?:[ \t]+|$)/u, '');
		line = line.replace(/[ \t]+#+[ \t]*$/u, '');
		line = line.replace(
			/^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/u,
			'',
		);
		const isTableLine =
			line.includes('|') &&
			((index + 1 < lines.length && TABLE_DELIMITER.test(lines[index + 1])) ||
				(index > 0 &&
					(TABLE_DELIMITER.test(lines[index - 1]) ||
						lines[index - 1].includes('|'))));
		out.push(projectInline(line, isTableLine, refLabels));
	}
	return out.join('\n');
}
