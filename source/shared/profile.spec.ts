import test from 'ava';
import {profileNameProblem} from '@/shared/profile';

const tooLong = 'use 64 characters or fewer.';

test('DEC-59 names are counted in characters, not UTF-16 units', t => {
	t.is(profileNameProblem('x'.repeat(64)), null);
	t.is(profileNameProblem('x'.repeat(65)), tooLong);
	t.is(profileNameProblem('🚀'.repeat(64)), null);
	t.is(profileNameProblem('🚀'.repeat(65)), tooLong);
	t.is(profileNameProblem(`  ${'x'.repeat(64)}  `), null);
});
