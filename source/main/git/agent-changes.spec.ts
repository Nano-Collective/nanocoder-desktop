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
