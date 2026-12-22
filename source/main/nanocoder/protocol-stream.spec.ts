import test from 'ava';
import {
	isFrame,
	ProtocolViolation,
	readFrames,
} from '@/main/nanocoder/protocol-stream';

async function collect(
	chunks: Array<Uint8Array | string>,
	maxFrameLength?: number,
) {
	const violations: string[] = [];
	const frames: unknown[] = [];
	const source = (async function* () {
		yield* chunks;
	})();
	try {
		for await (const frame of readFrames(
			source,
			line => violations.push(line),
			maxFrameLength,
		)) {
			frames.push(frame);
		}
		return {frames, violations, error: undefined};
	} catch (error) {
		return {frames, violations, error};
	}
}

test('accepts JSON-RPC requests, notifications and responses', t => {
	t.true(isFrame({jsonrpc: '2.0', id: 1, method: 'initialize'}));
	t.true(isFrame({jsonrpc: '2.0', method: 'session/update'}));
	t.true(isFrame({jsonrpc: '2.0', id: 1, result: {}}));
});

test('ACP-15 the frame size limit applies before parsing regardless of newline boundaries', async t => {
	const line = '{"jsonrpc":"2.0","method":"a"}';
	for (const chunks of [
		[line + '\n'],
		[line, '\n'],
		[line.slice(0, 5), line.slice(5) + '\n'],
	]) {
		const {frames, violations, error} = await collect(chunks, line.length - 1);
		t.true(error instanceof ProtocolViolation);
		t.is(violations.length, 1);
		t.is(frames.length, 0);
		t.is((await collect(chunks, line.length)).frames.length, 1);
	}
});
