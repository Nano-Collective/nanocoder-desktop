import test from 'ava';
import {E2E_ONBOARDED_SWITCH} from '@/main/first-run';
import {E2E_HIDDEN_SWITCH} from '@/main/window-presentation';
import {e2eArguments, FIXED_SCALE_SWITCH} from './launch-options';

test('a first-run launch leaves out the onboarded switch, even when it was passed', t => {
	t.deepEqual(e2eArguments(['.', E2E_ONBOARDED_SWITCH], '0', true), [
		'.',
		FIXED_SCALE_SWITCH,
		E2E_HIDDEN_SWITCH,
	]);
	t.deepEqual(e2eArguments(['.'], '1', true), ['.']);
});
