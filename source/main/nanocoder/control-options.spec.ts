import test from 'ava';
import {
	projectConfigOptions,
	sessionModeOptions,
} from '@/main/nanocoder/control-options';

const offered = (id = 'model', values = ['fixture-model']) => ({
	id,
	type: 'select',
	category: 'model',
	name: id,
	currentValue: values[0],
	options: values.map(value => ({name: value, value})),
});

test('unknown config IDs are ignored, never passed to the renderer (CHAT-10 ACP-14)', t => {
	t.deepEqual(projectConfigOptions([offered('credential')]), []);
});

test('hostile option arrays whose property reads throw fail closed (ACP-13 SEC-07)', t => {
	const hostile = new Proxy([{id: 'normal'}], {
		getOwnPropertyDescriptor() {
			throw new Error('secret getter');
		},
	});
	t.deepEqual(sessionModeOptions(hostile), []);
	t.is(projectConfigOptions(hostile), undefined);
});
