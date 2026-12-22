import {MAX_DIFF_ROWS} from '@/shared/review';

export {MAX_DIFF_ROWS};
export const DIFF_ROW_HEIGHT = 20.8;
const DIFF_OVERSCAN = 8;

interface DiffWindow {
	start: number;
	end: number;
	totalHeight: number;
}

export function mountedDiffRows(
	window: Pick<DiffWindow, 'start' | 'end'>,
	...pinned: Array<number | null | undefined>
): number[] {
	const indices = new Set(
		Array.from(
			{length: Math.max(0, window.end - window.start)},
			(_, offset) => window.start + offset,
		),
	);
	for (const index of pinned)
		if (
			index !== null &&
			index !== undefined &&
			index >= 0 &&
			index < MAX_DIFF_ROWS
		)
			indices.add(index);
	return [...indices].sort((a, b) => a - b);
}

export function diffOffsets(
	rowCount: number,
	wrappedLines?: ReadonlyMap<number, number>,
): number[] {
	const offsets = [0];
	let lines = 0;
	for (let i = 0; i < Math.min(rowCount, MAX_DIFF_ROWS); i++) {
		lines += wrappedLines?.get(i) ?? 1;
		offsets.push(lines * DIFF_ROW_HEIGHT);
	}
	return offsets;
}

export function diffRowAt(offsets: readonly number[], top: number): number {
	let lo = 0;
	let hi = offsets.length - 1;
	while (lo < hi) {
		const middle = Math.ceil((lo + hi) / 2);
		if (offsets[middle] > top) hi = middle - 1;
		else lo = middle;
	}
	return lo;
}

export function diffWindow(
	offsets: readonly number[],
	scrollTop: number,
	viewportHeight: number,
): DiffWindow {
	const count = offsets.length - 1;
	const top = Math.max(0, scrollTop);
	const bottom = top + Math.max(0, viewportHeight);
	const last = diffRowAt(offsets, bottom);
	return {
		start: Math.max(0, diffRowAt(offsets, top) - DIFF_OVERSCAN),
		end: Math.min(count, last + Number(offsets[last] < bottom) + DIFF_OVERSCAN),
		totalHeight: offsets[count],
	};
}

export function scrollTopForRow(
	rowIndex: number,
	currentTop: number,
	viewportHeight: number,
	offsets: readonly number[],
	alignment: 'nearest' | 'center' = 'nearest',
): number {
	const count = offsets.length - 1;
	if (rowIndex < 0 || rowIndex >= count) return currentTop;
	const rowTop = offsets[rowIndex];
	const rowBottom = offsets[rowIndex + 1];
	const maxTop = Math.max(0, offsets[count] - viewportHeight);
	if (rowBottom - rowTop > viewportHeight) return rowTop;
	if (alignment === 'center')
		return Math.max(
			0,
			Math.min(maxTop, (rowTop + rowBottom - viewportHeight) / 2),
		);
	if (rowTop < currentTop) return Math.min(rowTop, maxTop);
	if (rowBottom > currentTop + viewportHeight)
		return Math.min(rowBottom - viewportHeight, maxTop);
	return Math.min(currentTop, maxTop);
}

export function diffRowKey(rowIndex: number): string {
	return `diff-row-${rowIndex}`;
}
