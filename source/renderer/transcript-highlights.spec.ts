import test from 'ava';
import {
	clearTranscriptFind,
	fieldFindSpans,
	inFindViewport,
	paintTranscriptFind,
} from '@/renderer/transcript-highlights';

const segment = (node: string, text: string) => ({node, text});

test('an edge never lands in an empty text node', t => {
	const [span] = fieldFindSpans(
		'row:user:0',
		[segment('a', ''), segment('b', 'xy'), segment('c', '')],
		'xy',
	);
	t.deepEqual(span.start, {node: 'b', offset: 0});
	t.deepEqual(span.end, {node: 'b', offset: 2});
});

test('painting or clearing outside a browser does nothing (A11Y-06 guard)', t => {
	t.is(paintTranscriptFind(null, 'api', null), null);
	t.notThrows(() => clearTranscriptFind());
});

test('viewport culling keeps visible and overscan rows and skips distant rows', t => {
	const viewport = {top: 100, bottom: 700};
	t.true(inFindViewport({top: 200, bottom: 260}, viewport, 300));
	t.true(inFindViewport({top: -250, bottom: -200}, viewport, 300));
	t.true(inFindViewport({top: 1000, bottom: 1040}, viewport, 300));
	t.false(inFindViewport({top: -500, bottom: -201}, viewport, 300));
	t.false(inFindViewport({top: 1001, bottom: 1100}, viewport, 300));
});
