import test from 'ava';
import {TurnTracker} from '@/main/git/turn-tracker';
import type {ProjectEvent, TurnEvent} from '@/shared/ipc';

function fixture() {
	const heads: Array<string | null> = [];
	const changed: string[] = [];
	const asked: Array<[string | null, string | null]> = [];
	let failHead = false;
	const tracker = new TurnTracker({
		head: async () => {
			if (failHead) throw new Error('git failed');
			return heads.shift() ?? null;
		},
		commits: async (_project, before, after) => {
			asked.push([before, after]);
			return after && after !== before
				? [{hash: after, subject: 'agent commit'}]
				: [];
		},
		relative: (_project, reported) => {
			const prefix = '/work/app/';
			const path = reported.startsWith(prefix)
				? reported.slice(prefix.length)
				: reported;
			return path.startsWith('..') || path.startsWith('/') ? undefined : path;
		},
		changed: projectId => changed.push(projectId),
	});
	const turn = (
		events: TurnEvent[],
		threadId = 'thread',
		replay = false,
	): ProjectEvent => ({
		type: 'turn',
		projectId: 'p',
		threadId,
		sequence: 1,
		events,
		...(replay ? {replay: {epoch: 'e', phase: 'begin' as const}} : {}),
	});
	const tool = (
		toolKind: string | undefined,
		...paths: string[]
	): TurnEvent => ({
		type: 'tool',
		id: 'call',
		toolKind,
		details: {locations: paths.map(path => ({path}))},
	});
	return {
		tracker,
		heads,
		changed,
		asked,
		turn,
		tool,
		failHead: () => {
			failHead = true;
		},
	};
}

test('GIT-05 a pre-dispatch refusal after an optimistic user echo preserves the earlier review', async t => {
	const f = fixture();
	await f.tracker.begin('p', 'one');
	f.tracker.observe(f.turn([f.tool('edit', '/work/app/kept.ts')], 'one'));
	await f.tracker.end('p', 'one', true);
	const previous = f.tracker.latest('p');
	await f.tracker.begin('p', 'two');
	f.tracker.observe(f.turn([{type: 'user', text: 'unsent'}], 'two'));
	await f.tracker.end('p', 'two', false, true);
	t.deepEqual(f.tracker.latest('p'), previous);
});
