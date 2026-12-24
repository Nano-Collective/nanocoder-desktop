import test from 'ava';
import {parseStatus} from '@/main/git/status-parser';

const z = (...records: string[]) =>
	Buffer.from(`${records.join('\u0000')}\u0000`);
const oid = 'a'.repeat(40);

test('GIT-02 ordinary changes map each side of the XY code', t => {
	const rec = (xy: string, path: string) =>
		`1 ${xy} N... 100644 100644 100644 ${oid} ${oid} ${path}`;
	const {entries} = parseStatus(
		z(
			rec('M.', 'a.ts'),
			rec('.M', 'b.ts'),
			rec('AM', 'c.ts'),
			rec('.D', 'd.ts'),
			rec('T.', 'e.ts'),
			rec('D.', 'f.ts'),
		),
	);
	t.deepEqual(
		entries.map(entry => [entry.path, entry.staged, entry.unstaged]),
		[
			['a.ts', 'modified', 'none'],
			['b.ts', 'none', 'modified'],
			['c.ts', 'added', 'modified'],
			['d.ts', 'none', 'deleted'],
			['e.ts', 'modified', 'none'],
			['f.ts', 'deleted', 'none'],
		],
	);
	t.true(entries.every(entry => !entry.untracked && !entry.conflicted));
});

test('GIT-02 malformed or unknown records are skipped, never guessed at', t => {
	const parsed = parseStatus(
		z(
			'1 too short',
			'2 short',
			'u short',
			'? ',
			'x unknown',
			'',
			'# branch.other x',
		),
	);
	t.deepEqual(parsed.entries, []);
	t.deepEqual(parsed.ignored, []);
});
