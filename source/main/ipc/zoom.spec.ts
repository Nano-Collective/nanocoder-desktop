import test from 'ava';
import {handleRequest, type Sender} from '@/main/ipc/handle-request';
import {
	getZoomPercent,
	resetZoom,
	type Zoomable,
	zoomRequestSchema,
} from '@/main/ipc/zoom';
import {APP_ORIGIN} from '@/main/security';

const sender: Sender = {url: 'app://renderer/index.html', isMainFrame: true};

function page(factor: number): Zoomable & {levels: number[]} {
	const levels: number[] = [];
	return {
		levels,
		getZoomFactor: () => factor,
		setZoomLevel: level => {
			levels.push(level);
		},
	};
}

test('zoom percent is the rounded zoom factor of the asking window', t => {
	t.is(getZoomPercent(page(1)), 100);
	t.is(getZoomPercent(page(0.8333)), 83);
	t.is(getZoomPercent(page(1.2)), 120);
});

test('reset returns the window to the default zoom level', t => {
	const contents = page(0.67);
	t.is(resetZoom(contents), 100);
	t.deepEqual(contents.levels, [0]);
});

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
