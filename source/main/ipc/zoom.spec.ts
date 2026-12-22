import test from 'ava';
import {handleRequest, type Sender} from '@/main/ipc/handle-request';
import {zoomRequestSchema} from '@/main/ipc/zoom';
import {APP_ORIGIN} from '@/main/security';

const sender: Sender = {url: 'app://renderer/index.html', isMainFrame: true};

test('zoom requests take no fields', async t => {
	let calls = 0;
	for (const payload of [{level: 3}, {factor: 2}, null, 'reset']) {
		const result = await handleRequest({
			sender,
			payload,
			schema: zoomRequestSchema,
			handler: () => {
				calls++;
				return 100;
			},
			allowedOrigins: [APP_ORIGIN],
		});
		t.false(result.ok);
		if (!result.ok) t.is(result.error.code, 'VALIDATION');
	}
	t.is(calls, 0);
});
