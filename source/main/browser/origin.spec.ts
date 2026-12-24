import test from 'ava';
import {checkPage, isLoopbackPage} from '@/main/browser/origin';

test('BRW-03/SEC-12 public hosts and look-alikes are refused', t => {
	for (const url of [
		'https://example.com/',
		'http://localhost.evil.com/',
		'http://127.0.0.1.evil.com/',
		'http://evil.com@localhost.evil.com/',
		'http://localhost@evil.com/',
		'http://192.168.1.10/',
		'http://10.0.0.1/',
		'http://0.0.0.0:3000/',
		'http://[::ffff:8.8.8.8]/',
		'http://foo.localhost/',
	])
		t.false(isLoopbackPage(url), url);
});

test('SEC-12 other schemes and malformed values are refused', t => {
	for (const url of [
		'file:///etc/passwd',
		'javascript:alert(1)',
		'data:text/html,<p>x</p>',
		'about:blank',
		'ftp://localhost/',
		'chrome://gpu',
		'app://index.html',
		'view-source:http://localhost/',
		'',
		'localhost:3000',
		'not a url',
		'http://',
	])
		t.false(isLoopbackPage(url), url);
});

test('BRW-03 public sites are refused until public browsing is on, loopback never needs it', t => {
	const off = {publicSites: false};
	const on = {publicSites: true};
	t.deepEqual(checkPage('http://localhost:5173/', off), {
		allowed: true,
		local: true,
	});
	t.deepEqual(checkPage('https://example.com/a?b=1', off), {
		allowed: false,
		reason: 'public-off',
	});
	t.deepEqual(checkPage('https://example.com/a?b=1', on), {
		allowed: true,
		local: false,
	});
	t.deepEqual(checkPage('http://localhost.evil.com/', off), {
		allowed: false,
		reason: 'public-off',
	});
});

test('SEC-12 other schemes, credentials and malformed values are refused even with public browsing on', t => {
	const on = {publicSites: true};
	for (const url of [
		'file:///etc/passwd',
		'javascript:alert(1)',
		'data:text/html,<p>x</p>',
		'about:blank',
		'ftp://example.com/',
		'chrome://gpu',
		'app://index.html',
		'view-source:https://example.com/',
	])
		t.deepEqual(checkPage(url, on), {allowed: false, reason: 'scheme'}, url);
	for (const url of [
		'https://user:pass@example.com/',
		'http://user@localhost:3000/',
		'',
		'not a url',
		'http://',
	])
		t.deepEqual(checkPage(url, on), {allowed: false, reason: 'invalid'}, url);
});
