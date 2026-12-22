import test from 'ava';
import {findLocalUrls, stripAnsi} from '@/shared/local-url';

const urls = (text: string) => findLocalUrls(text).map(match => match.url);

test('TERM-05 public hosts, look-alikes, credentials and other schemes are never offered', t => {
	for (const text of [
		'http://example.com:3000/',
		'http://localhost.evil.com:3000/',
		'http://localhost.evil.com/',
		'http://127.0.0.1.evil.com/',
		'http://127.300.0.1:3000/',
		'ftp://localhost:21/',
		'http://user:pw@localhost:3000/',
		'http://user@localhost:3000/',
		'http://0.0.0.0:3000/',
		'xhttp://localhost:3000/',
		'http://evil.com/?next=http://localhost:3000/',
		'http://evil.com/localhost:3000/',
		'mailto:me@localhost:3000',
	])
		t.deepEqual(urls(text), [], text);
});

test('TERM-05 colour codes around an address are ignored when text is cleaned first', t => {
	const raw =
		'\u001b[36m  ➜  Local:\u001b[0m   \u001b[1mhttp://localhost:5173/\u001b[22m';
	t.is(stripAnsi(raw), '  ➜  Local:   http://localhost:5173/');
	t.deepEqual(urls(stripAnsi(raw)), ['http://localhost:5173/']);
	t.is(stripAnsi('\u001b]8;;http://x\u0007link\u001b]8;;\u0007'), 'link');
});
