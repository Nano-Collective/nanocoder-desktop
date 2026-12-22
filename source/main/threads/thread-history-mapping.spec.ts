import {randomUUID} from 'node:crypto';
import test from 'ava';
import {promptTag} from '@/main/store/prompt-authenticator';
import type {ThreadHistory} from '@/main/store/thread-execution-identities';
import {mapThreadReplay} from '@/main/threads/thread-history-mapping';
import type {TurnEvent} from '@/shared/ipc';

function replay() {
	return {
		scope: {
			projectId: randomUUID(),
			threadId: randomUUID(),
			sessionId: 'unicode/session/é/\u{1F680}',
		},
		generation: 2,
		firstSequence: 10,
		epoch: randomUUID(),
		events: [
			{type: 'user', text: 'private prompt sentinel'},
			{
				type: 'tool',
				id: 'provider/opaque-id',
				title: 'private task sentinel',
				status: 'completed',
				delegation: {role: 'explore', history: false},
				details: {input: 'private input sentinel'},
			},
			{type: 'text', text: 'private answer sentinel'},
		] satisfies TurnEvent[],
	};
}

test('replayed user prompts require exact scoped HMAC authentication (#70 S3)', t => {
	const input = replay();
	const events: TurnEvent[] = [
		{type: 'user', text: '[image not displayed]'},
		{type: 'text', text: 'reply 1'},
		{type: 'user', text: 'prompt with embedded attachment content'},
		{type: 'text', text: 'reply 2'},
	];
	// Without prior provenance (imported or legacy session), all replayed user events are excluded.
	const unknown = mapThreadReplay({...input, events});
	const unknownUsers = unknown.events.filter(event => event.type === 'user');
	t.deepEqual(
		unknownUsers.map(event => event.excludeFromHistory),
		[true, true],
	);

	const key = Buffer.alloc(32, 7);
	const withProvenance: ThreadHistory = {
		revision: 1,
		generation: 1,
		sequence: 10,
		complete: true,
		turns: [
			{
				id: randomUUID(),
				ordinal: 0,
				outcome: 'completed',
				promptTag: promptTag(
					key,
					{...input.scope, turnId: randomUUID()},
					'[image not displayed]',
				),
			},
			{
				id: randomUUID(),
				ordinal: 1,
				outcome: 'completed',
			},
		],
		executions: [],
	};
	const replayed = mapThreadReplay({
		...input,
		events,
		history: withProvenance,
		promptKey: key,
		generation: 3,
		firstSequence: 20,
	});
	const replayedUsers = replayed.events.filter(event => event.type === 'user');
	t.deepEqual(
		replayedUsers.map(event => event.excludeFromHistory),
		[true, true],
	);
	const trusted = {
		...withProvenance,
		turns: withProvenance.turns.map((turn, i) => ({
			...turn,
			promptTag:
				i === 0
					? promptTag(
							key,
							{...input.scope, turnId: turn.id},
							events[0].type === 'user' ? events[0].text : '',
						)
					: undefined,
		})),
	};
	const matching = mapThreadReplay({
		...input,
		events,
		history: trusted,
		promptKey: key,
	});
	t.deepEqual(
		matching.events
			.filter(event => event.type === 'user')
			.map(event => event.excludeFromHistory),
		[undefined, true],
	);
	const swapped = mapThreadReplay({
		...input,
		events: [events[2], events[3], events[0], events[1]],
		history: {...trusted, complete: false},
		promptKey: key,
	});
	t.deepEqual(
		swapped.events
			.filter(event => event.type === 'user')
			.map(event => event.excludeFromHistory),
		[true, true],
	);
});

function replayPrompts(typed: Array<string | undefined>, rendered: string[]) {
	const input = replay();
	const key = Buffer.alloc(32, 7);
	const history: ThreadHistory = {
		revision: 1,
		generation: 1,
		sequence: 10,
		complete: true,
		turns: typed.map((text, ordinal) => {
			const id = randomUUID();
			return {
				id,
				ordinal,
				outcome: 'completed',
				promptTag: text && promptTag(key, {...input.scope, turnId: id}, text),
			};
		}),
		executions: [],
	};
	return {
		...input,
		history,
		promptKey: key,
		events: rendered.map<TurnEvent>(text => ({type: 'user', text})),
	};
}

function recallFlags(mapped: ReturnType<typeof mapThreadReplay>) {
	return mapped.events
		.filter(event => event.type === 'user')
		.map(event => event.excludeFromHistory);
}

test('CHAT-08 CHAT-16 a shortened replay cannot substitute a mixed A for the cleared typed A', t => {
	const input = replayPrompts(['A', 'B', undefined], ['B', 'A']);
	const mapped = mapThreadReplay(input);
	t.deepEqual(recallFlags(mapped), [true, true]);
	t.false(mapped.patch.complete);
});
