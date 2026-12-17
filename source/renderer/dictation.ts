export function insertSpeech(
	value: string,
	start: number,
	end: number,
	speech: string,
) {
	const before = value.slice(0, start);
	const after = value.slice(end);
	const left = before + (/[^\s([{]$/u.test(before) ? ' ' : '') + speech.trim();
	return {
		draft: left + (/^[\p{L}\p{N}]/u.test(after) ? ' ' : '') + after,
		caret: left.length,
	};
}

export const dictionaryKey = 'desktop.speech-terms.v1';
export function dictionary(source: string) {
	const terms = new Map<string, string>();
	const invalid = new Error(
		'Use one unique spoken phrase = technical term per line, up to 64 terms.',
	);
	if (source.length > 4096) throw invalid;
	for (const line of source.split('\n')) {
		if (!line.trim()) continue;
		const match =
			/^([a-zA-Z0-9]+(?: [a-zA-Z0-9]+)*)\s*=\s*([a-zA-Z0-9][a-zA-Z0-9.+#_-]{0,63})$/u.exec(
				line.trim(),
			);
		if (!match || match[1].length > 64 || terms.size >= 64) throw invalid;
		const phrase = match[1].toLowerCase();
		if (terms.has(phrase)) throw invalid;
		terms.set(phrase, match[2]);
	}
	return terms;
}

export function correctSpeech(text: string, terms: Map<string, string>) {
	if (!terms.size) return text;
	const alternatives = [...terms.keys()]
		.sort((a, b) => b.length - a.length)
		.join('|');
	return text.replace(
		new RegExp('\\b(?:' + alternatives + ')\\b', 'gi'),
		match => terms.get(match.toLowerCase()) ?? match,
	);
}
