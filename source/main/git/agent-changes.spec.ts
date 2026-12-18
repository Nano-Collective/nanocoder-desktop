import test from 'ava';
import {AgentChangesService} from '@/main/git/agent-changes';
import type {TurnFileSnapshot} from '@/main/git/turn-snapshots';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {TimelineEntry, TimelineRead} from '@/main/nanocoder/timeline';
import type {AgentDiffMode, ReviewDiff, TurnReview} from '@/shared/review';

const entry = (over: Partial<TimelineEntry>): TimelineEntry => ({
	id: 'c1',
	seq: 1,
	truncateToMessageIndex: 2,
	filesChanged: ['a.txt'],
	createdFiles: [],
	...over,
});

const textDiff = (
	path: string,
	diff = '@@ -1 +1 @@\n-x\n+y\n',
): ReviewDiff => ({
	path,
	staged: false,
	kind: 'text',
	diff,
	added: 1,
	removed: 1,
});

const defaultSnapshot: TurnFileSnapshot = {
	kind: 'text',
	content: 'after\n',
	bytes: 6,
};

function setup(
	over: {
		turn?: Partial<TurnReview> | null;
		enabled?: boolean;
		entries?: TimelineEntry[] | Error;
		reads?: Record<string, TimelineRead | Error>;
		snapshot?: TurnFileSnapshot | undefined;
		hasSnapshot?: boolean;
		compared?: ReviewDiff;
		comparedText?: ReviewDiff;
		changedSinceTurn?: boolean;
		session?: boolean;
	} = {},
) {
	const liveCalls: Array<{before: string | null; path: string}> = [];
	const textCalls: Array<{
		before: string | null;
		after: string | null;
		path: string;
	}> = [];
	const reads: Array<{checkpointId: string; path: string}> = [];
	const turn: TurnReview | null =
		over.turn === null
			? null
			: {
					threadId: 'thread',
					running: false,
					touched: ['a.txt'],
					headBefore: null,
					headAfter: null,
					commits: [],
					...over.turn,
				};
	const snap =
		over.hasSnapshot === false ? undefined : (over.snapshot ?? defaultSnapshot);
	const service = new AgentChangesService({
		tracker: {
			latest: () => turn,
			snapshot: () => snap,
		},
		gate: () =>
			over.enabled === false
				? {enabled: false, reason: 'not offered'}
				: {enabled: true, reason: null},
		snapshots: () =>
			over.session === false
				? undefined
				: {
						list: async () => {
							const value = over.entries ?? [entry({})];
							if (value instanceof Error) throw value;
							return value;
						},
						read: async (checkpointId, path) => {
							reads.push({checkpointId, path});
							const value = over.reads?.[path] ?? {
								kind: 'text',
								content: 'before\n',
							};
							if (value instanceof Error) throw value;
							return value;
						},
					},
		compare: async (_projectId, path, before) => {
			liveCalls.push({before, path});
			return over.compared ?? textDiff(path, '@@ -1 +1,2 @@\n-x\n+y\n+human\n');
		},
		compareText: async (_projectId, path, before, after) => {
			textCalls.push({before, after, path});
			return over.comparedText ?? over.compared ?? textDiff(path);
		},
		changedSinceTurn: async () => over.changedSinceTurn ?? false,
	});
	return {service, liveCalls, textCalls, reads};
}

const ask = (
	service: AgentChangesService,
	path = 'a.txt',
	mode?: AgentDiffMode,
) => service.diff({projectId: 'p', path, ...(mode ? {mode} : {})});

test('GIT-09 agent mode compares before-image with the in-memory end-of-turn copy, not the live file', async t => {
	const {service, liveCalls, textCalls, reads} = setup({
		entries: [
			entry({id: 'c2', seq: 2}),
			entry({id: 'c1', seq: 1}),
			entry({id: 'old', seq: 0, truncateToMessageIndex: 0}),
		],
		snapshot: {kind: 'text', content: 'agent end\n', bytes: 10},
		changedSinceTurn: true,
	});
	const result = await ask(service);
	t.like(result, {
		kind: 'text',
		path: 'a.txt',
		added: 1,
		changedSinceTurn: true,
	});
	t.deepEqual(reads, [{checkpointId: 'c1', path: 'a.txt'}]);
	t.deepEqual(textCalls, [
		{before: 'before\n', after: 'agent end\n', path: 'a.txt'},
	]);
	t.deepEqual(liveCalls, []);
});

test('GIT-09 live mode compares before-image against the live file on disk', async t => {
	const {service, liveCalls, textCalls} = setup({
		changedSinceTurn: true,
	});
	const result = await ask(service, 'a.txt', 'live');
	t.like(result, {kind: 'text', path: 'a.txt', changedSinceTurn: true});
	if (result.kind === 'text') t.true(result.diff.includes('+human'));
	t.deepEqual(liveCalls, [{before: 'before\n', path: 'a.txt'}]);
	t.deepEqual(textCalls, []);
});

test('GIT-09 a file the turn created or deleted diffs against null cleanly', async t => {
	const created = setup({
		entries: [entry({filesChanged: ['a.txt'], createdFiles: ['a.txt']})],
		snapshot: {kind: 'text', content: 'fresh\n', bytes: 6},
	});
	t.like(await ask(created.service), {kind: 'text', changedSinceTurn: false});
	t.deepEqual(created.textCalls, [
		{before: null, after: 'fresh\n', path: 'a.txt'},
	]);
	t.deepEqual(created.reads, []);

	const deleted = setup({
		snapshot: {kind: 'missing'},
		changedSinceTurn: true,
	});
	t.like(await ask(deleted.service), {kind: 'text', changedSinceTurn: true});
	t.deepEqual(deleted.textCalls, [
		{before: 'before\n', after: null, path: 'a.txt'},
	]);
});

test('GIT-10 every missing snapshot falls back with its own reason and never misattributes live edits', async t => {
	const cases: Array<[string, ReturnType<typeof setup>, RegExp]> = [
		['gate off', setup({enabled: false}), /not offered/],
		['no turn', setup({turn: null}), /no turn/i],
		['running', setup({turn: {running: true}}), /still working/i],
		['not touched', setup({turn: {touched: []}}), /did not edit this file/i],
		['no session', setup({session: false}), /no longer has this chat/i],
		['list fails', setup({entries: new Error('x')}), /could not list/i],
		['no checkpoint', setup({entries: []}), /took no snapshot/i],
		[
			'binary or pruned',
			setup({
				reads: {'a.txt': {kind: 'unavailable', reason: 'pruned or binary'}},
			}),
			/pruned or binary/,
		],
		[
			'read fails',
			setup({reads: {'a.txt': new Error('x')}}),
			/could not read/i,
		],
		['no end-of-turn copy', setup({hasSnapshot: false}), /end-of-turn copy/i],
		[
			'turn snapshot budget',
			setup({
				snapshot: {
					kind: 'budget',
					reason: 'turn snapshot limit was reached',
				},
			}),
			/snapshot limit/,
		],
		[
			'binary at turn end',
			setup({
				snapshot: {
					kind: 'binary',
					reason: 'This is a binary file, so there is no text diff.',
				},
			}),
			/binary/,
		],
		[
			'too large at turn end',
			setup({
				snapshot: {
					kind: 'too-large',
					reason: 'larger than 1 MiB',
				},
			}),
			/larger than 1 MiB/,
		],
		[
			'binary diff',
			setup({
				comparedText: {
					path: 'a.txt',
					staged: false,
					kind: 'binary',
					reason: 'This is a binary file, so there is no text diff.',
				},
			}),
			/binary/,
		],
		[
			'too large diff',
			setup({
				comparedText: {
					path: 'a.txt',
					staged: false,
					kind: 'too-large',
					reason: 'larger than 1 MiB',
				},
			}),
			/larger than 1 MiB/,
		],
	];
	for (const [name, {service}, reason] of cases) {
		const result = await ask(service);
		t.is(result.kind, 'fallback', name);
		if (result.kind === 'fallback') t.regex(result.reason, reason, name);
	}
});

test('GIT-09 a file the agent left as it was reports no change and still flags later disk edits', async t => {
	const {service} = setup({
		comparedText: {path: 'a.txt', staged: false, kind: 'none', reason: 'same'},
		changedSinceTurn: true,
	});
	t.like(await ask(service), {kind: 'none', changedSinceTurn: true});
});

test('SEC-03 a path that is not a plain relative path is refused before Nanocoder or Git are asked', async t => {
	const {service, liveCalls, textCalls, reads} = setup({
		turn: {touched: ['../x']},
	});
	for (const path of ['../x', '/etc/passwd', '', 'a/../../b'])
		await t.throwsAsync(ask(service, path), {instanceOf: IpcFailure});
	t.deepEqual(liveCalls, []);
	t.deepEqual(textCalls, []);
	t.deepEqual(reads, []);
});

test('GIT-09 availability follows the capability gate', t => {
	t.deepEqual(setup().service.availability('p'), {enabled: true, reason: null});
	t.deepEqual(setup({enabled: false}).service.availability('p'), {
		enabled: false,
		reason: 'not offered',
	});
});
