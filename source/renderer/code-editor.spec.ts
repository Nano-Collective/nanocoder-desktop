import {EditorState} from '@codemirror/state';
import test from 'ava';
import {editorText} from '@/renderer/code-editor';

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
