import {FILE_LIMITS} from '@/main/files/limits';
import {GIT_LIMITS} from '@/main/git/git-service';

export type TextDiffResult =
	| {kind: 'text'; diff: string; added: number; removed: number}
	| {kind: 'none' | 'binary' | 'too-large'; reason: string};

const CONTEXT = 3;
const MAX_EDIT_DISTANCE = 1_500;

type EditOp =
	| {kind: 'equal'; line: string}
	| {kind: 'remove'; line: string}
	| {kind: 'add'; line: string};

function splitLines(text: string): string[] {
	if (!text) return [];
	const lines: string[] = [];
	let start = 0;
	while (start < text.length) {
		const nl = text.indexOf('\n', start);
		if (nl === -1) {
			lines.push(text.slice(start));
			break;
		}
		lines.push(text.slice(start, nl + 1));
		start = nl + 1;
	}
	return lines;
}

function myers(a: readonly string[], b: readonly string[]): EditOp[] {
	const n = a.length;
	const m = b.length;
	if (n === 0) return b.map(line => ({kind: 'add', line}));
	if (m === 0) return a.map(line => ({kind: 'remove', line}));
	const limit = Math.min(n + m, MAX_EDIT_DISTANCE);
	const offset = limit;
	const v = new Int32Array(2 * limit + 1);
	const trace: Int32Array[] = [];

	for (let d = 0; d <= limit; d++) {
		trace.push(v.slice(offset - d, offset + d + 1));
		for (let k = -d; k <= d; k += 2) {
			let x: number;
			if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
				x = v[offset + k + 1];
			} else {
				x = v[offset + k - 1] + 1;
			}
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) return backtrack(trace, a, b);
		}
	}

	return [
		...a.map(line => ({kind: 'remove' as const, line})),
		...b.map(line => ({kind: 'add' as const, line})),
	];
}

function backtrack(
	trace: readonly Int32Array[],
	a: readonly string[],
	b: readonly string[],
): EditOp[] {
	const ops: EditOp[] = [];
	let x = a.length;
	let y = b.length;
	for (let d = trace.length - 1; d >= 0; d--) {
		const slice = trace[d];
		const k = x - y;
		const at = (diag: number) => slice[diag + d];
		const prevK =
			k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
		const prevX = at(prevK);
		const prevY = prevX - prevK;
		while (x > prevX && y > prevY) {
			ops.push({kind: 'equal', line: a[x - 1]});
			x--;
			y--;
		}
		if (d > 0) {
			if (x === prevX) ops.push({kind: 'add', line: b[prevY]});
			else ops.push({kind: 'remove', line: a[prevX]});
			x = prevX;
			y = prevY;
		}
	}
	return ops.reverse();
}

function diffLines(a: readonly string[], b: readonly string[]): EditOp[] {
	let prefix = 0;
	const maxPrefix = Math.min(a.length, b.length);
	while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix++;
	let suffix = 0;
	const maxSuffix = Math.min(a.length - prefix, b.length - prefix);
	while (
		suffix < maxSuffix &&
		a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
	)
		suffix++;
	const ops: EditOp[] = [];
	for (let i = 0; i < prefix; i++) ops.push({kind: 'equal', line: a[i]});
	for (const op of myers(
		a.slice(prefix, a.length - suffix),
		b.slice(prefix, b.length - suffix),
	))
		ops.push(op);
	for (let i = a.length - suffix; i < a.length; i++)
		ops.push({kind: 'equal', line: a[i]});
	return ops;
}

function formatRange(start: number, count: number): string {
	return count === 1 ? `${start}` : `${start},${count}`;
}

function pushOp(out: string[], prefix: string, line: string): void {
	if (line.endsWith('\n')) {
		out.push(`${prefix}${line.slice(0, -1)}`);
	} else {
		out.push(`${prefix}${line}`);
		out.push('\\ No newline at end of file');
	}
}

export function unifiedDiff(
	label: string,
	before: string | null,
	after: string | null,
	maxBytes: number = GIT_LIMITS.diffBytes,
): TextDiffResult {
	if (before !== null && Buffer.byteLength(before) > FILE_LIMITS.previewBytes)
		return {
			kind: 'too-large',
			reason:
				"This file's earlier version is larger than 1 MiB. Open the file in an editor to review it.",
		};
	if (after !== null && Buffer.byteLength(after) > FILE_LIMITS.previewBytes)
		return {
			kind: 'too-large',
			reason:
				"This file's end-of-turn version is larger than 1 MiB. Open the file in an editor to review it.",
		};
	if (before?.includes('\u0000') || after?.includes('\u0000'))
		return {
			kind: 'binary',
			reason: 'This is a binary file, so there is no text diff.',
		};
	if (before === after || (before ?? '') === (after ?? ''))
		return {kind: 'none', reason: 'The agent left this file as it was.'};

	const aLines = before === null ? [] : splitLines(before);
	const bLines = after === null ? [] : splitLines(after);
	const ops = diffLines(aLines, bLines);

	const out: string[] = [
		`diff --git a/${label} b/${label}`,
		before === null ? '--- /dev/null' : `--- a/${label}`,
		after === null ? '+++ /dev/null' : `+++ b/${label}`,
	];

	let added = 0;
	let removed = 0;
	let oldLine = 1;
	let newLine = 1;
	const positioned = ops.map(op => {
		const row = {op, oldLine, newLine};
		if (op.kind !== 'add') oldLine++;
		if (op.kind !== 'remove') newLine++;
		return row;
	});

	let index = 0;
	while (index < positioned.length) {
		while (index < positioned.length && positioned[index].op.kind === 'equal')
			index++;
		if (index >= positioned.length) break;
		const hunkStart = Math.max(0, index - CONTEXT);
		let hunkEnd = index;
		let trailingEqual = 0;
		for (let i = index; i < positioned.length; i++) {
			if (positioned[i].op.kind === 'equal') {
				trailingEqual++;
				if (trailingEqual > CONTEXT * 2) {
					hunkEnd = i - CONTEXT - 1;
					break;
				}
				hunkEnd = i;
			} else {
				trailingEqual = 0;
				hunkEnd = i;
			}
		}
		// Trim trailing context past CONTEXT lines at end of file.
		let lastChange = hunkEnd;
		while (
			lastChange >= hunkStart &&
			positioned[lastChange].op.kind === 'equal'
		)
			lastChange--;
		hunkEnd = Math.min(positioned.length - 1, lastChange + CONTEXT);

		let oldCount = 0;
		let newCount = 0;
		const body: string[] = [];
		for (let i = hunkStart; i <= hunkEnd; i++) {
			const {op} = positioned[i];
			if (op.kind === 'equal') {
				oldCount++;
				newCount++;
				pushOp(body, ' ', op.line);
			} else if (op.kind === 'remove') {
				oldCount++;
				removed++;
				pushOp(body, '-', op.line);
			} else {
				newCount++;
				added++;
				pushOp(body, '+', op.line);
			}
		}
		const first = positioned[hunkStart];
		const oldStart = oldCount === 0 ? first.oldLine - 1 : first.oldLine;
		const newStart = newCount === 0 ? first.newLine - 1 : first.newLine;
		out.push(
			`@@ -${formatRange(oldStart, oldCount)} +${formatRange(newStart, newCount)} @@`,
		);
		for (const line of body) out.push(line);
		index = hunkEnd + 1;
	}

	if (added === 0 && removed === 0)
		return {kind: 'none', reason: 'The agent left this file as it was.'};

	const diff = `${out.join('\n')}\n`;
	if (Buffer.byteLength(diff, 'utf8') > maxBytes)
		return {
			kind: 'too-large',
			reason:
				'This diff is larger than 1 MiB. Open the file in an editor to review it.',
		};
	return {kind: 'text', diff, added, removed};
}
