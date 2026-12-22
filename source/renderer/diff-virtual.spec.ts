import test from 'ava';
import {
	DIFF_ROW_HEIGHT,
	diffOffsets,
	diffRowKey,
	diffWindow,
	MAX_DIFF_ROWS,
	mountedDiffRows,
	scrollTopForRow,
} from '@/renderer/diff-virtual';

const full = diffOffsets(MAX_DIFF_ROWS);

test('GIT-04 the virtual window mounts only viewport rows and bounded overscan', t => {
	t.deepEqual(diffWindow(full, 0, 208), {
		start: 0,
		end: 18,
		totalHeight: MAX_DIFF_ROWS * DIFF_ROW_HEIGHT,
	});
	t.deepEqual(diffWindow(full, 50_000, 208), {
		start: 2_395,
		end: 2_422,
		totalHeight: MAX_DIFF_ROWS * DIFF_ROW_HEIGHT,
	});
});

test('GIT-04 pinned keyboard rows stay bounded and in full-model DOM order', t => {
	t.deepEqual(
		mountedDiffRows({start: 20, end: 23}, 5, 24),
		[5, 20, 21, 22, 24],
	);
	t.deepEqual(mountedDiffRows({start: 20, end: 23}, 21, 21), [20, 21, 22]);
});

test('GIT-04 the last virtual window includes the last capped row and nothing beyond it', t => {
	const lastTop = (MAX_DIFF_ROWS - 10) * DIFF_ROW_HEIGHT;
	const window = diffWindow(full, lastTop, 10 * DIFF_ROW_HEIGHT);
	t.is(window.start, MAX_DIFF_ROWS - 18);
	t.is(window.end, MAX_DIFF_ROWS);
	t.is(window.totalHeight, MAX_DIFF_ROWS * DIFF_ROW_HEIGHT);
	t.deepEqual(diffWindow(diffOffsets(3), 0, 500), {
		start: 0,
		end: 3,
		totalHeight: 3 * DIFF_ROW_HEIGHT,
	});
});

test('GIT-07 scrolling to a row keeps a visible row put and brings an offscreen row into view', t => {
	const height = 10 * DIFF_ROW_HEIGHT;
	t.is(scrollTopForRow(4, 0, height, full), 0);
	t.is(scrollTopForRow(20, 0, height, full), 11 * DIFF_ROW_HEIGHT);
	t.is(
		scrollTopForRow(4, 50 * DIFF_ROW_HEIGHT, height, full),
		4 * DIFF_ROW_HEIGHT,
	);
	t.is(
		scrollTopForRow(MAX_DIFF_ROWS - 1, 0, height, full),
		(MAX_DIFF_ROWS - 10) * DIFF_ROW_HEIGHT,
	);
	t.is(scrollTopForRow(MAX_DIFF_ROWS, 0, height, full), 0);
});

test('GIT-07 row keys use stable full-model coordinates as the viewport moves', t => {
	const before = diffWindow(full, 0, 208);
	const after = diffWindow(full, 50_000, 208);
	const shared = before.start;
	t.is(diffRowKey(shared), 'diff-row-0');
	t.is(diffRowKey(after.start), `diff-row-${after.start}`);
	t.not(diffRowKey(after.start), diffRowKey(after.start + 1));
});

test('FILE-03 direct line jumps leave context below the target as the panel settles', t => {
	const height = 10 * DIFF_ROW_HEIGHT;
	const centre = scrollTopForRow(20, 0, height, diffOffsets(100), 'center');
	t.true(Math.abs(centre - 15.5 * DIFF_ROW_HEIGHT) < 0.01);
	t.is(scrollTopForRow(1, 0, height, diffOffsets(100), 'center'), 0);
	t.is(
		scrollTopForRow(99, 0, height, diffOffsets(100), 'center'),
		90 * DIFF_ROW_HEIGHT,
	);
});

test('GIT-04 wrapped rows keep logical coordinates and use the full height for scrolling', t => {
	const h = DIFF_ROW_HEIGHT;
	const offsets = diffOffsets(
		40,
		new Map([
			[10, 40],
			[20, 3],
		]),
	);
	t.is(offsets[11], 50 * h);
	t.deepEqual(diffWindow(offsets, 30 * h, 10 * h), {
		start: 2,
		end: 19,
		totalHeight: 81 * h,
	});
	t.is(scrollTopForRow(10, 0, 10 * h, offsets), 10 * h);
	t.is(scrollTopForRow(20, 0, 10 * h, offsets), 52 * h);
});
