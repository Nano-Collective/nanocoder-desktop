import test from 'ava';
import {
	addActivity,
	createTurnHistory,
	decisionActivity,
	type HistoryItem,
} from '@/renderer/activity-history';
import type {
	PermissionRequestInfo,
	ProjectEvent,
	ThreadInfo,
} from '@/shared/ipc';

const thread: ThreadInfo = {
	id: 'thread',
	projectId: 'project',
	archiveState: 'active',
	mode: 'normal',
	title: 'private title',
	runState: 'running',
	sessionCwd: '',
	nanocoderSessionId: null,
	lastActivityAt: '',
	viewOnlyReason: null,
};
const info = (state: ThreadInfo['runState']): ProjectEvent => ({
	type: 'thread',
	sequence: 1,
	projectId: thread.projectId,
	thread: {...thread, runState: state},
});
const turn: Extract<ProjectEvent, {type: 'turn'}> = {
	type: 'turn',
	sequence: 2,
	projectId: thread.projectId,
	threadId: thread.id,
	events: [],
	result: {ok: true, value: {stopReason: 'end_turn'}},
};

test('CHAT-22 live thread completion wins over a normal stop, and is recorded once', t => {
	const observe = createTurnHistory();
	t.is(observe(info('ready')), undefined);
	t.is(
		observe({...turn, replay: {epoch: 'previous', phase: 'complete'}}),
		undefined,
	);
	t.is(observe(info('ready')), undefined);
	for (const [state, status] of [
		['failed', 'Failed'],
		['interrupted', 'Interrupted'],
		['ready', 'Finished'],
	] as const) {
		observe(info('running'));
		observe(info('waiting-approval'));
		observe(info('running'));
		observe(turn);
		t.deepEqual(observe(info(state)), {
			projectId: 'project',
			threadId: 'thread',
			status,
		});
		t.is(observe(info(state)), undefined);
	}
});

test('CHAT-22 cancelled, limited and removed turns are not marked finished', t => {
	const observe = createTurnHistory();
	observe(info('running'));
	observe({...turn, result: {ok: true, value: {stopReason: 'cancelled'}}});
	t.is(observe(info('interrupted'))?.status, 'Cancelled');
	observe(info('running'));
	observe({...turn, result: {ok: true, value: {stopReason: 'max_tokens'}}});
	t.is(observe(info('ready'))?.status, 'Token limit reached');
	observe(info('running'));
	observe(turn);
	observe({
		type: 'thread-removed',
		threadId: thread.id,
		projectId: thread.projectId,
		sequence: 3,
	});
	t.is(observe(info('ready')), undefined);
});

test('CHAT-22 only confirmed, offered tool options produce tool decisions, without command text', t => {
	const request: PermissionRequestInfo = {
		id: 'private-id',
		title: 'private command',
		options: [
			{id: 'yes', name: 'yes', kind: 'reject_once'},
			{id: 'no', name: 'no', kind: 'allow_always'},
		],
	};
	t.deepEqual(decisionActivity(thread, request, 'yes'), {
		projectId: 'project',
		threadId: 'thread',
		status: 'Tool denied · Resolved',
	});
	t.is(
		decisionActivity(thread, request, 'no')?.status,
		'Tool approved · Resolved',
	);
	t.is(decisionActivity(thread, request, 'withdrawn'), undefined);
	t.is(
		decisionActivity(thread, {...request, question: true}, 'no')?.status,
		'Question answered · Resolved',
	);
	t.is(
		decisionActivity(
			thread,
			{
				...request,
				schedule: {projectId: 'project', root: '', instructions: ''},
			},
			'yes',
		)?.status,
		'Schedule declined · Resolved',
	);
});

test('CHAT-22 keep only the 50 most recent in-memory outcomes', t => {
	let list: HistoryItem[] = [];
	for (let time = 0; time <= 50; time++)
		list = addActivity(
			list,
			{threadId: thread.id, projectId: thread.projectId, status: 'Finished'},
			time,
		);
	t.is(list.length, 50);
	t.is(list[0].time, 50);
	t.is(list.at(-1)?.time, 1);
});
