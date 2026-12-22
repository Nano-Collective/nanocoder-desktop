import test from 'ava';
import {parseDiff, selectLines} from '@/renderer/diff-parse';

const diff = [
	'diff --git a/a.ts b/a.ts',
	'index 111..222 100644',
	'--- a/a.ts',
	'+++ b/a.ts',
	'@@ -1,4 +1,5 @@',
	' one',
	'-two',
	'+TWO',
	'+TWO AND A HALF',
	' three',
	'@@ -20,2 +21,2 @@ function x()',
	' keep',
	'-gone',
	'+here',
	'\\ No newline at end of file',
	'',
].join('\n');

test('GIT-07 a selection of headers alone is no selection, and headers inside a range are skipped', t => {
	const rows = parseDiff(diff);
	t.is(selectLines(rows, 0, 3), null);
	t.is(selectLines(rows, 4, 4), null);
	const across = selectLines(rows, 7, 12);
	t.truthy(across);
	t.false(across?.excerpt.includes('@@'));
	t.deepEqual(parseDiff(''), []);
});
