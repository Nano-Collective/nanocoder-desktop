import test from 'ava';
import {createThreadStream, WAITING_LIMIT} from '@/renderer/thread-stream';
import type {ProjectEvent, ThreadSnapshot} from '@/shared/ipc';

type ThreadTurn = Extract<ProjectEvent, {type: 'turn'}>;
const snapshot = (
	sequence: number,
	projectId = 'project-a',
): ThreadSnapshot => ({
	thread: {
		id: 'thread-a',
		projectId,
		nanocoderSessionId: 'saved-session',
		title: 'fixture thread',
		archiveState: 'active',
		runState: 'ready',
		lastActivityAt: '2026-10-30T14:00:00.000Z',
		sessionCwd: '/fixture',
		mode: 'normal',
		viewOnlyReason: null,
	},
	sequence,
	replaying: false,
	events: [{type: 'text', text: `prefix ${sequence}`}],
});
const turn = (sequence: number, projectId = 'project-a'): ThreadTurn => ({
	type: 'turn',
	projectId,
	threadId: 'thread-a',
	sequence,
	events: [{type: 'text', text: `delta ${sequence}`}],
});
function fixture() {
	const delivered: Array<ThreadSnapshot | ThreadTurn> = [];
	const gaps: Array<{threadId: string; token: number}> = [];
	const stream = createThreadStream({
		onSnapshot: value => delivered.push(value),
		onTurn: value => delivered.push(value),
		onGap: (threadId, token) => gaps.push({threadId, token}),
	});
	stream.selectProject('project-a');
	return {stream, delivered, gaps};
}

const firstEpoch = 'b60c4d2a-f55e-4e8f-b397-84f65adc1aac';
const boundary = (
	sequence: number,
	epoch: string,
	phase: 'begin' | 'complete' | 'failed',
): ThreadTurn =>
	Object.assign(turn(sequence), {events: [], replay: {epoch, phase}});

test('CHAT-08 replay completion requests only a snapshot and never appends an uncommitted prefix', t => {
	const {stream, delivered, gaps} = fixture();
	stream.replace(stream.begin('thread-a'), snapshot(0));
	stream.receive(boundary(1, firstEpoch, 'begin'));
	stream.receive(boundary(2, firstEpoch, 'complete'));
	t.is(gaps.length, 1);
	t.deepEqual(delivered, [snapshot(0), boundary(1, firstEpoch, 'begin')]);
	t.true(
		stream.replace(
			gaps[0].token,
			Object.assign(snapshot(2), {replayEpoch: firstEpoch}),
		),
	);
});

test('events waiting for a snapshot are bounded and an overflow reads a newer snapshot (CHAT-04)', t => {
	const {stream, delivered, gaps} = fixture();
	stream.replace(stream.begin('thread-a'), snapshot(0));
	const extra = 50;
	for (let sequence = 2; sequence < WAITING_LIMIT + extra; sequence++)
		stream.receive(turn(sequence));
	t.is(gaps.length, 1);
	t.true(stream.waiting('thread-a') <= WAITING_LIMIT);
	const latest = WAITING_LIMIT + extra - 1;
	t.false(stream.replace(gaps[0].token, snapshot(1)));
	t.is(gaps.length, 2);
	t.true(stream.replace(gaps[1].token, snapshot(latest)));
	t.deepEqual(delivered.at(-1), snapshot(latest));
	stream.receive(turn(latest + 1));
	t.deepEqual(delivered.at(-1), turn(latest + 1));
});
