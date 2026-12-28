import test from 'ava';
import {fileToken} from '@/renderer/composer-files';

test('CHAT-16 only a standalone @ token ending at the caret opens project files', t => {
	t.deepEqual(fileToken('@', 1, 1), {query: '', start: 0, end: 1});
	t.deepEqual(fileToken('See\n@src/tr later', 11, 11), {
		query: 'src/tr',
		start: 4,
		end: 11,
	});
	for (const text of ['me@example', 'git@host', '/help', 'a @b ', '@foo@bar'])
		t.is(fileToken(text, text.length, text.length), null);
	t.is(fileToken('@text', 2, 2), null);
	t.is(fileToken('@text', 0, 5), null);
});
