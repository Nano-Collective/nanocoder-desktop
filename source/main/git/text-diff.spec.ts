import test from 'ava';
import {unifiedDiff} from '@/main/git/text-diff';

test('GIT-09 unifiedDiff enforces binary, input size and diff output size limits', t => {
	t.like(unifiedDiff('bin.dat', 'a\u0000b', 'a'), {kind: 'binary'});
	t.like(unifiedDiff('bin.dat', 'a', 'a\u0000b'), {kind: 'binary'});
	t.like(unifiedDiff('big.txt', 'a'.repeat(1_048_577), 'b'), {
		kind: 'too-large',
	});
	t.like(unifiedDiff('big.txt', 'a', 'b'.repeat(1_048_577)), {
		kind: 'too-large',
	});
	t.like(unifiedDiff('cap.txt', 'a\n', 'b\n'.repeat(100), 50), {
		kind: 'too-large',
	});
});
