import {randomUUID} from 'node:crypto';
import test, {type ExecutionContext} from 'ava';
import {agentRunRepository} from '@/main/store/agent-runs';
import {threadHistoryFixture} from '@/main/store/fixtures/thread-history';
import {usageHistory} from '@/main/store/usage-history';
import type {ProjectOperationLease} from '@/main/threads/project-operations';
import {createTurnRecorder} from '@/main/threads/thread-turn-recorder';
import type {ThreadInfo, TurnEvent} from '@/shared/ipc';

function fixture(t: ExecutionContext) {
	const f = threadHistoryFixture(t);
	const history = usageHistory(f.database);
	const lease = {} as ProjectOperationLease;
	const thread: ThreadInfo = {
		projectId: f.scope.projectId,
		id: f.scope.threadId,
		nanocoderSessionId: f.scope.sessionId,
		title: 'fixture',
		archiveState: 'active',
		runState: 'ready',
		lastActivityAt: new Date().toISOString(),
		sessionCwd: f.root,
		mode: 'normal',
		viewOnlyReason: null,
	};
	const recorder = createTurnRecorder({
		store: {
			threadHistory: f.repository,
			agentRuns: agentRunRepository(f.database),
			usageHistory: history,
		},
		operations: {assertCurrent() {}},
	});
	t.teardown(() => recorder.dispose());
	const user = {type: 'user', text: 'fixture user message'} as const;
	const start = () => {
		recorder.startTurn(thread, f.scope.sessionId, lease, true, undefined, {
			provider: 'A',
			model: 'model-a',
		});
		recorder.append(thread, [user]);
	};
	return {history, lease, thread, recorder, user, start};
}

test('CHAT-19 replay, rejected dispatch and intermediate chunks cannot book a parent report', t => {
	const {history, lease, thread, recorder, user, start} = fixture(t);
	history.change('enable');
	const event: TurnEvent = {
		type: 'text',
		text: 'fixture',
		metadata: {usage: {totalTokens: 999, cost: 2}},
	};
	recorder.commitReplay(thread, [user, event], lease, randomUUID(), () =>
		t.fail(),
	);
	start();
	recorder.rollbackUnstartedTurn(thread.id, lease, user.text);
	recorder.endTurn(thread.id, lease);
	t.deepEqual(history.read().rows, []);
	start();
	recorder.append(thread, [event]);
	recorder.append(
		thread,
		[],
		{ok: true, value: {stopReason: 'cancelled'}},
		true,
		lease,
	);
	t.is(history.read().rows.length, 1);
	t.like(history.read().rows[0], {
		provider: 'A',
		model: 'model-a',
		tokens: null,
		estimate: null,
	});
});

test('CHAT-19 starting while paused cannot record later, and a history failure does not fail a prompt', t => {
	const {history, lease, thread, recorder, start} = fixture(t);
	const done = {ok: true, value: {stopReason: 'end_turn'}} as const;
	start();
	history.change('enable');
	recorder.append(thread, [], done);
	recorder.endTurn(thread.id, lease);
	t.deepEqual(history.read().rows, []);
	let attempted = false;
	history.record = () => {
		attempted = true;
		throw new Error('fixture write error');
	};
	start();
	t.notThrows(() => recorder.append(thread, [], done));
	t.true(attempted);
	t.like(recorder.log(thread.id)?.result, done);
});
