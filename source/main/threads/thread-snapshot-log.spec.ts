import test, {type ExecutionContext} from 'ava';
import {appendToSnapshot} from '@/main/threads/thread-snapshot-log';
import {applyEvents, emptyTranscript} from '@/renderer/transcript';
import type {TurnEvent} from '@/shared/ipc';

const logOf = (events: TurnEvent[], limit?: number) => {
	const log: TurnEvent[] = [];
	for (const event of events)
		appendToSnapshot(log, [structuredClone(event)], limit);
	return log;
};

// Row ids derived from the first chunk differ; the renderer re-derives them.
const rendered = (events: TurnEvent[]) => {
	const transcript = applyEvents(emptyTranscript, structuredClone(events));
	return {
		...transcript,
		items: transcript.items.map(item => ({...item, rowId: undefined})),
	};
};

const sameTranscript = (t: ExecutionContext, events: TurnEvent[]) => {
	const log = logOf(events);
	t.deepEqual(rendered(log), rendered(events));
	return log;
};

const text = (value: string, messageId?: string): TurnEvent => ({
	type: 'text',
	text: value,
	...(messageId && {messageId}),
});
const context = (used: number): TurnEvent => ({
	type: 'context',
	used,
	size: 1000,
});

test('CHAT-05 separate messages, user rows and metadata are never joined away', t => {
	sameTranscript(t, [
		{type: 'user', text: 'one'},
		{type: 'user', text: 'two'},
		{type: 'user', text: 'three', messageId: 'u'},
		{type: 'user', text: ' more', messageId: 'u'},
		text('a'),
		{...text('b'), metadata: {durationMs: 1}},
		text('c'),
		{type: 'metadata', metadata: {usage: {inputTokens: 1}}},
		{type: 'user', text: 'four'},
		{...context(1), metadata: {usage: {outputTokens: 2}}},
		context(2),
		{type: 'mode', id: 'plan'},
		{type: 'mode', id: 'normal'},
		{type: 'commands', commands: [{name: 'a', description: 'a'}]},
		{type: 'commands', commands: []},
	]);
});

test('CHAT-05 repeated tool, compaction and session message updates fold into one', t => {
	const events: TurnEvent[] = [
		{type: 'user', text: 'prompt'},
		{type: 'tool', id: 'a', title: 'read', status: 'pending', toolKind: 'read'},
	];
	for (let index = 0; index < 300; index++)
		events.push({
			type: 'tool',
			id: 'a',
			status: 'in_progress',
			title: undefined,
			details: index % 2 ? {output: `o${index}`} : {input: `i${index}`},
		});
	events.push({type: 'tool', id: 'a', status: 'completed'});
	events.push({type: 'tool', id: 'a', status: 'in_progress', title: 'late'});
	events.push({type: 'tool', id: 'a', status: 'in_progress', title: 'later'});
	events.push({type: 'tool', id: 'b', approvalOnly: true});
	events.push({type: 'tool', id: 'b', title: 'second'});
	for (let index = 0; index < 100; index++)
		events.push({type: 'compaction-chunk', id: 'c', text: 's'});
	for (let index = 0; index < 100; index++)
		events.push({type: 'session-message', id: 'm', text: 'x', append: true});
	const log = sameTranscript(t, events);
	t.true(log.length <= 10, `${log.length} events`);
});

test('PERF-04 a message that keeps growing is split so older parts can be dropped', t => {
	const limit = 400_000;
	const log: TurnEvent[] = [];
	appendToSnapshot(log, [{type: 'user', text: 'prompt'}], limit);
	for (let index = 0; index < 2000; index++)
		appendToSnapshot(log, [text('z'.repeat(1000))], limit);
	t.true(JSON.stringify(log).length <= limit);
	t.true(log.length > 3);
});
