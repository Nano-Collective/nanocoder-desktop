import test from 'ava';
import {filterModels, readFavourites} from '@/renderer/model-favourites';

test('CHAT-10 favourites never add stale models or cross provider boundaries', t => {
	const options = [
		{value: 'code', label: 'Coding'},
		{value: 'chat', label: 'Chat'},
	];
	const saved = readFavourites(
		JSON.stringify([
			['one', 'code'],
			['one', 'removed'],
			['two', 'chat'],
		]),
	);
	t.deepEqual(filterModels(options, 'one', '', saved), [options[0]]);
	t.deepEqual(filterModels(options, 'two', '', saved), [options[1]]);
	t.deepEqual(filterModels(options, 'one', ' cODinG ', saved), [options[0]]);
	t.deepEqual(filterModels(options, 'one', 'CHAT', saved), []);
	t.deepEqual(filterModels(options, 'one', 'CHAT'), [options[1]]);
});

test('CHAT-10 damaged local preferences cannot prevent opening the model list', t => {
	for (const value of ['[', 'null', '{}', '[null, 4, ["p",2]]'])
		t.deepEqual(readFavourites(value), []);
});
