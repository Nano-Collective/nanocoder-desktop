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

test('BRW-03 private, link-local and metadata addresses are refused with public browsing on or off', t => {
	for (const url of [
		'http://10.0.0.5/',
		'http://172.16.0.1/',
		'http://172.31.255.255/',
		'http://192.168.1.1/',
		'http://169.254.169.254/latest/meta-data/',
		'http://100.64.0.1/',
		'http://0.0.0.0/',
		'http://[fd00::1]/',
		'http://[fc00::1]/',
		'http://[fe80::1]/',
		'http://[::]/',
		'http://[::ffff:127.0.0.1]/',
		'http://[::ffff:192.168.1.1]/',
		'http://metadata.google.internal/',
		'http://printer.local/',
		'http://printer.local./',
	])
		for (const publicSites of [true, false])
			t.deepEqual(
				checkPage(url, {publicSites}),
				{allowed: false, reason: 'private'},
				`${url} ${publicSites}`,
			);
});

test('BRW-03 addresses just outside the private ranges and look-alike names stay public', t => {
	for (const url of [
		'http://8.8.8.8/',
		'http://11.0.0.1/',
		'http://172.15.255.255/',
		'http://172.32.0.1/',
		'http://192.167.1.1/',
		'http://192.169.0.1/',
		'http://169.253.1.1/',
		'http://100.63.255.255/',
		'http://100.128.0.1/',
		'http://[2001:db8::1]/',
		'http://[::ffff:8.8.8.8]/',
		'https://example.com/',
		'https://local.example.com/',
		'https://notlocal.com/',
		'https://internal.example.com/',
		'https://mylocalhost.com/',
	]) {
		t.deepEqual(
			checkPage(url, {publicSites: true}),
			{allowed: true, local: false},
			url,
		);
		t.deepEqual(
			checkPage(url, {publicSites: false}),
			{allowed: false, reason: 'public-off'},
			url,
		);
	}
});

test('BRW-03 localhost., names under .localhost and plain loopback are local with public browsing on or off', t => {
	for (const url of [
		'http://localhost./',
		'http://foo.localhost/',
		'http://app.dev.localhost:3000/',
		'http://foo.localhost./',
	])
		for (const publicSites of [true, false])
			t.deepEqual(
				checkPage(url, {publicSites}),
				{allowed: true, local: true},
				`${url} ${publicSites}`,
			);
	t.true(isLoopbackPage('http://foo.localhost/'));
});
