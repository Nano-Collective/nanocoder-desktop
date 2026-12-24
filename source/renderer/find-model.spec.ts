import test from 'ava';
import {
	findKeyAction,
	findTextRanges,
	initialFindState,
	openFind,
	reconcileFindMatches,
	setFindQuery,
	stepFind,
} from '@/renderer/find-model';

function match(id: string) {
	return {id, target: id, start: 0, end: 1};
}

function searched(ids: string[], query = 'api') {
	const typed = setFindQuery(openFind(initialFindState<string>()), query);
	return reconcileFindMatches(typed, ids.map(match));
}

test('stepping with no active result starts at the first or last result', t => {
	const idle = {...searched(['a', 'b', 'c']), activeIndex: -1, activeId: null};
	t.is(stepFind(idle, 1).activeId, 'a');
	t.is(stepFind(idle, -1).activeId, 'c');
	t.is(stepFind(searched([]), 1).activeId, null);
});

test('text search keeps offsets right when lowercasing changes the length', t => {
	t.deepEqual(findTextRanges('İx', 'x'), [{start: 1, end: 2}]);
	t.deepEqual(findTextRanges('ΑΣ', 'ας'), [{start: 0, end: 2}]);
});

test('A11Y-01 issue 74 the find box yields chords outside its reserved bindings', t => {
	for (const mac of [false, true]) {
		const find = {key: 'f', ctrlKey: !mac, metaKey: mac};
		t.is(findKeyAction(find, mac), 'select-all');
		t.is(findKeyAction({...find, shiftKey: true}, mac), 'none');
		t.is(findKeyAction({...find, altKey: true}, mac), 'none');
		t.is(findKeyAction({...find, ctrlKey: mac, metaKey: !mac}, mac), 'none');
		t.is(findKeyAction({...find, ctrlKey: true, metaKey: true}, mac), 'none');
		t.is(findKeyAction({...find, key: 'Enter'}, mac), 'none');
	}
});
