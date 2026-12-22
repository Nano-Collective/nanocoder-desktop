import test from 'ava';
import {
	createThreadConversations,
	type ThreadConversationState,
} from '@/renderer/thread-conversations';
import type {ProjectEvent, ThreadSnapshot, TurnEvent} from '@/shared/ipc';

const snapshot = (
	id: string,
	events: TurnEvent[] = [],
	projectId = 'project-a',
): ThreadSnapshot => ({
	thread: {
		id,
		projectId,
		title: id,
		nanocoderSessionId: null,
		mode: 'normal',
		sessionCwd: '/fixture',
		archiveState: 'active',
		runState: 'new',
		viewOnlyReason: null,
		lastActivityAt: '2026-10-30T14:00:00.000Z',
	},
	sequence: events.length ? 1 : 0,
	replaying: false,
	events,
});
const turn = (
	events: TurnEvent[],
	threadId = 'a',
	projectId = 'project-a',
): Extract<ProjectEvent, {type: 'turn'}> => ({
	type: 'turn',
	projectId,
	threadId,
	sequence: 2,
	events,
});

function fixture(
	onChange?: (state: ThreadConversationState) => void,
	now?: () => number,
	maxViews?: number,
) {
	const changes: ThreadConversationState[] = [];
	const timers: {callback(): void; delayMs: number; cancelled: boolean}[] = [];
	const conversations = createThreadConversations({
		onChange: state => {
			changes.push(state);
			onChange?.(state);
		},
		clock: {
			schedule(callback, delayMs) {
				const timer = {callback, delayMs, cancelled: false};
				timers.push(timer);
				return () => {
					timer.cancelled = true;
				};
			},
		},
		...(now && {now}),
		...(maxViews !== undefined && {maxViews}),
	});
	conversations.selectProject('project-a');
	conversations.selectThread('a');
	return {conversations, changes, timers};
}

test('approval display and closure flush all preceding content immediately and cancel old frame callbacks (CHAT-05, ACP-10)', t => {
	const {conversations, changes, timers} = fixture();
	const request = {
		id: 'request-a',
		title: 'offered action',
		options: [{id: 'deny', name: 'deny', kind: 'reject_once' as const}],
	};
	conversations.receive(turn([{type: 'text', text: 'before approval'}]));
	conversations.receive(turn([{type: 'permission', request}]));
	t.deepEqual(conversations.getState().transcript.permissions, [request]);
	t.is(conversations.getState().transcript.items[0]?.text, 'before approval');
	const first = changes.find(state => state.transcript.permissions.length);
	t.is(first?.transcript.items[0]?.text, 'before approval');
	conversations.receive(turn([{type: 'permission-closed', id: request.id}]));
	t.deepEqual(conversations.getState().transcript.permissions, []);
	const before = changes.length;
	for (const timer of timers) {
		t.true(timer.cancelled);
		timer.callback();
	}
	t.is(changes.length, before);
});

test('a refused repeated prompt restores only its unsent draft and never settles an earlier cached subagent (CHAT-04, CHAT-07, SUB-04)', t => {
	const {conversations} = fixture();
	conversations.snapshot(
		snapshot('a', [
			{type: 'user', text: 'same prompt'},
			{
				type: 'tool',
				id: 'subagent:opaque',
				status: 'in_progress',
				delegation: {history: false},
			},
		]),
	);
	const before = conversations.getState().transcript.items[1];
	conversations.setDraft(' same prompt ');
	const ticket = conversations.beginTurn('a');
	if (!ticket) return t.fail('the selected draft should begin a turn');
	t.true(
		conversations.finishTurn(ticket, {
			ok: true,
			value: {stopReason: 'cancelled'},
		}),
	);
	t.is(conversations.getState().draft, ' same prompt ');
	t.is(conversations.getState().transcript.items[1], before);
});

test('a restore into a removed thread is refused (#73)', t => {
	const {conversations} = fixture();
	const read = conversations.readDraft('project-a', 'a');
	conversations.remove('a');
	t.false(
		conversations.setDraftIfMatch(
			'project-a',
			'a',
			read.revision,
			'stashed text',
		),
	);
});

test('a view that waits for an approval is kept when the cache is full (PERF-04)', t => {
	const conversations = createThreadConversations({
		onChange() {},
		clock: {schedule: () => () => {}},
		maxViews: 1,
	});
	const request = {
		id: 'request-a',
		title: 'offered action',
		options: [{id: 'deny', name: 'deny', kind: 'reject_once' as const}],
	};
	conversations.selectProject('project-a');
	conversations.selectThread('a');
	conversations.snapshot(snapshot('a', [{type: 'permission', request}]));
	conversations.selectThread('b');
	conversations.receive({
		...turn([{type: 'text', text: 'b reply'}], 'b'),
		result: {ok: true, value: {stopReason: 'end_turn'}},
	});
	conversations.selectThread('a');
	t.is(conversations.getState().transcript.permissions.length, 1);
});

test('CHAT-08 a snapshot result cannot measure a turn that ended out of view', t => {
	let clock = 50;
	const {conversations} = fixture(undefined, () => clock);
	const events: TurnEvent[] = [{type: 'user', text: 'prompt'}];
	conversations.receive(turn(events));
	conversations.flush();
	clock += 60_000;
	conversations.snapshot({
		...snapshot('a', [...events, {type: 'text', text: 'answered'}]),
		result: {ok: true, value: {stopReason: 'end_turn'}},
	});
	t.false(Object.hasOwn(conversations.getTranscript().items[0], 'elapsedMs'));
});

test('a refused queued send leaves the empty draft empty (#70)', t => {
	const {conversations} = fixture();
	const ticket = conversations.beginTurn('a', 'held in the queue');
	if (!ticket) return t.fail('Expected a follow-up send ticket');
	conversations.finishTurn(ticket, {
		ok: false,
		error: {code: 'NOT_FOUND', message: 'The claim expired', retryable: false},
	});
	t.is(conversations.getState().draft, '');
	t.false(
		conversations
			.getState()
			.transcript.items.some(item => item.kind === 'user'),
	);
});
