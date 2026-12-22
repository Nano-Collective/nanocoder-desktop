import {EditorState} from '@codemirror/state';
import test from 'ava';
import {clampLine, editorText} from '@/renderer/code-editor';

test('FILE-13 saving editor text preserves line endings including inserted lines', t => {
	for (const separator of ['\r\n', '\n', '\r']) {
		const text = ['first', 'second', ''].join(separator);
		const state = EditorState.create({doc: text});
		const edited = state.update({
			changes: {from: 0, to: 5, insert: 'changed\nnew'},
		}).state.doc;
		t.is(
			editorText(edited, text),
			['changed', 'new', 'second', ''].join(separator),
		);
	}
});

test('FILE-03 clampLine bounds requested line numbers to the document line count', t => {
	t.is(clampLine(1, 10), 1);
	t.is(clampLine(5, 10), 5);
	t.is(clampLine(99, 10), 10);
	t.is(clampLine(0, 10), 1);
	t.is(clampLine(-4, 10), 1);
	t.is(clampLine(3.7, 10), 1);
	t.is(clampLine(Number.NaN, 10), 1);
	t.is(clampLine(2, 0), 1);
});
