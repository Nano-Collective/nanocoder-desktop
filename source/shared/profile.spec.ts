import test from 'ava';
import {PROFILE_NAME_PROBLEMS, profileNameProblem} from '@/shared/profile';

const tooLong = 'use 64 characters or fewer.';

test('DEC-59 every name problem is one of the listed messages', t => {
	t.deepEqual(
		['   ', 'x'.repeat(65), 'a\nb'].map(profileNameProblem),
		Object.values(PROFILE_NAME_PROBLEMS),
	);
	t.is(PROFILE_NAME_PROBLEMS.tooLong, tooLong);
});

test('DEC-59 names are counted in characters, not UTF-16 units', t => {
	t.is(profileNameProblem('x'.repeat(64)), null);
	t.is(profileNameProblem('x'.repeat(65)), tooLong);
	t.is(profileNameProblem('🚀'.repeat(64)), null);
	t.is(profileNameProblem('🚀'.repeat(65)), tooLong);
	t.is(profileNameProblem(`  ${'x'.repeat(64)}  `), null);
});

test('DEC-59 an oversized name is refused without splitting it into characters', t => {
	const iterate = String.prototype[Symbol.iterator];
	let walked = 0;
	String.prototype[Symbol.iterator] = function (this: string) {
		walked++;
		return iterate.call(this);
	};
	let problem: string | null;
	try {
		problem = profileNameProblem('x'.repeat(5_000_000));
	} finally {
		String.prototype[Symbol.iterator] = iterate;
	}
	t.is(problem, tooLong);
	t.is(walked, 0);
});
