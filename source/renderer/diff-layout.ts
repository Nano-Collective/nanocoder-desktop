import type {DiffRow} from '@/renderer/diff-parse';
import {DIFF_ROW_HEIGHT, diffOffsets} from '@/renderer/diff-virtual';

export function measureDiff(
	element: HTMLElement,
	rows: readonly DiffRow[],
	wrap: boolean,
) {
	const context = document.createElement('canvas').getContext('2d');
	const style = getComputedStyle(element);
	if (context) context.font = `${style.fontSize} ${style.fontFamily}`;
	const probe = document.createElement('div');
	probe.className = 'diff-measure';
	probe.setAttribute('aria-hidden', 'true');
	element.append(probe);
	const available = probe.getBoundingClientRect().width;
	const gutter = element.clientWidth - available;
	const long = new Map<number, HTMLDivElement>();
	let width = 0;
	for (const [index, row] of rows.entries()) {
		const length = context?.measureText(row.text.replace(/\t/gu, '    ')).width;
		if (!wrap) {
			width = Math.max(width, length ?? 0);
		} else if (length === undefined || length >= available - 1) {
			const text = document.createElement('div');
			text.textContent = row.text;
			long.set(index, text);
			probe.append(text);
		}
	}
	// Let Chromium break long lines once, including tabs, wide glyphs and words.
	const counts = new Map<number, number>();
	for (const [index, text] of long) {
		const height = text.getBoundingClientRect().height;
		if (height > DIFF_ROW_HEIGHT)
			counts.set(index, Math.round(height / DIFF_ROW_HEIGHT));
	}
	probe.remove();
	return {
		width: wrap ? 0 : Math.ceil(width + gutter),
		offsets: diffOffsets(rows.length, counts),
	};
}
