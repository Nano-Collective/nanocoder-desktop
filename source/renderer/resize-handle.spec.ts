import test from 'ava';
import {keyStep, parsePanelSizes} from '@/renderer/resize-handle';

test('arrow keys along the axis step the size, other keys do nothing', t => {
	t.is(keyStep('ArrowRight', 'x'), 16);
	t.is(keyStep('ArrowLeft', 'x'), -16);
	t.is(keyStep('ArrowDown', 'y'), 16);
	t.is(keyStep('ArrowUp', 'y'), -16);
	t.is(keyStep('ArrowUp', 'x'), null);
	t.is(keyStep('a', 'y'), null);
});

test('saved sizes keep only finite positive numbers for known panels', t => {
	t.deepEqual(parsePanelSizes(null), {});
	t.deepEqual(parsePanelSizes('not json'), {});
	t.deepEqual(
		parsePanelSizes('{"rail":240.6,"workbench":-1,"bottom":"300","other":5}'),
		{rail: 241},
	);
});
