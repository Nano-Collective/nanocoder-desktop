import test from 'ava';
import {providerSetupRequest} from '@/shared/provider-setup';

test('CHAT-10 provider setup limits secrets and endpoint overrides at the bridge', t => {
	const request = (answers: Record<string, string>, scope = 'user') =>
		providerSetupRequest.safeParse({
			action: 'save',
			template: 'custom',
			scope,
			answers,
		}).success;
	t.true(
		request(
			{apiKey: 'temporary-key', baseUrl: 'http://localhost:9000/v1'},
			'session',
		),
	);
	t.true(request({baseUrl: 'https://example.org/v1', sdkProvider: 'google'}));
	for (const answers of [
		{apiKey: 'temporary-key'},
		{baseUrl: 'https://user:pass@example.org/'},
		{baseUrl: 'http://example.org/'},
		{baseUrl: 'https://example.org/?key=secret'},
		{extra: 'unexpected'},
		{providerName: 'test\nname'},
		{sdkProvider: 'unknown'},
	] as Record<string, string>[])
		t.false(request(answers));
});
