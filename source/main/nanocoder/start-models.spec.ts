import test from 'ava';
import {parseStartModels, startWithMeta} from '@/main/nanocoder/start-models';

const valid = {
	providers: ['alpha', 'beta'],
	provider: 'alpha',
	model: 'a-1',
	models: ['a-1', 'a-2'],
};

test('DEC-51 accepts a well-formed model list and copies it', t => {
	const parsed = parseStartModels(valid);
	t.deepEqual(parsed, valid);
	t.not(parsed?.models, valid.models);
});

test('DEC-51 refuses a model list with the wrong shape, control characters or too many names', t => {
	for (const bad of [
		null,
		'x',
		[],
		{...valid, providers: 'alpha'},
		{...valid, provider: ''},
		{...valid, model: 3},
		{...valid, models: ['ok', 7]},
		{...valid, models: ['bad\nname']},
		{...valid, models: Array.from({length: 2_001}, (_, i) => `m${i}`)},
		{...valid, model: 'x'.repeat(513)},
		{provider: 'alpha'},
	])
		t.is(parseStartModels(bad), null);
});

test('DEC-51 builds the startWith meta from non-empty choices only', t => {
	t.deepEqual(startWithMeta({provider: 'beta', model: 'b-2'}), {
		'nanocoder/startWith': {provider: 'beta', model: 'b-2'},
	});
	t.deepEqual(startWithMeta({model: 'b-2'}), {
		'nanocoder/startWith': {model: 'b-2'},
	});
	t.deepEqual(startWithMeta({provider: '', model: ''}), {});
	t.deepEqual(startWithMeta({}), {});
	t.deepEqual(startWithMeta(undefined), {});
});
