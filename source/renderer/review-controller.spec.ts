import test from 'ava';
import {
	defaultSide,
	ReviewController,
	type ReviewState,
} from '@/renderer/review-controller';
import type {FilesEvent} from '@/shared/files';
import type {IpcResult} from '@/shared/ipc';
import type {
	AgentDiff,
	ReviewDiff,
	ReviewEntry,
	ReviewStatus,
} from '@/shared/review';

const entry = (
	path: string,
	extra: Partial<ReviewEntry> = {},
): ReviewEntry => ({
	path,
	oldPath: null,
	staged: 'none',
	unstaged: 'none',
	untracked: false,
	conflicted: false,
	touched: false,
	...extra,
});

const status = (
	entries: ReviewEntry[],
	agentChanges: {enabled: boolean; reason: string | null} = {
		enabled: false,
		reason: null,
	},
): ReviewStatus => ({
	available: true,
	git: {path: '/usr/bin/git', version: '2.40.0'},
	head: 'h',
	branch: 'main',
	entries,
	notShown: 0,
	turn: null,
	agentChanges,
});

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const fail = (message: string): IpcResult<never> => ({
	ok: false,
	error: {code: 'UNAVAILABLE', message, retryable: false},
});
const textDiff = (path: string, staged: boolean): ReviewDiff => ({
	path,
	staged,
	kind: 'text',
	diff: '@@ -1 +1 @@\n-a\n+b\n',
	added: 1,
	removed: 1,
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

function fixture() {
	const calls: string[] = [];
	const countedStatusReads: boolean[] = [];
	let listener: ((event: FilesEvent) => void) | undefined;
	const states: ReviewState[] = [];
	const holds: Array<ReturnType<typeof deferred<IpcResult<ReviewStatus>>>> = [];
	let current: IpcResult<ReviewStatus> = ok(status([]));
	let diff: (path: string, staged: boolean) => Promise<IpcResult<ReviewDiff>> =
		async (path, staged) => ok(textDiff(path, staged));
	let agent: (
		path: string,
		mode?: 'agent' | 'live',
	) => Promise<IpcResult<AgentDiff>> = async path =>
		ok({
			path,
			kind: 'text',
			diff: '@@ -2 +2 @@\n-x\n+y\n',
			added: 1,
			removed: 1,
			changedSinceTurn: false,
		});
	const controller = new ReviewController(
		{
			agentDiff: async ({path, mode}) => {
				calls.push(mode === 'live' ? `agent:${path}:live` : `agent:${path}`);
				return agent(path, mode);
			},
			status: async ({includeLineCounts}) => {
				countedStatusReads.push(includeLineCounts === true);
				calls.push('status');
				const hold = holds.shift();
				return hold ? hold.promise : current;
			},
			diff: async ({path, staged}) => {
				calls.push(`diff:${path}:${staged}`);
				return diff(path, staged);
			},
			onEvent: next => {
				listener = next;
				return () => {
					listener = undefined;
				};
			},
		},
		state => states.push(state),
	);
	return {
		controller,
		calls,
		countedStatusReads,
		holds,
		states,
		emit: (event: FilesEvent) => listener?.(event),
		set: (value: IpcResult<ReviewStatus>) => {
			current = value;
		},
		setAgent: (next: typeof agent) => {
			agent = next;
		},
		setDiff: (next: typeof diff) => {
			diff = next;
		},
		flush: () => new Promise<void>(resolve => setImmediate(resolve)),
	};
}

test('GIT-03 the staged side opens first only when nothing is left unstaged', t => {
	t.true(defaultSide(entry('a', {staged: 'modified'})));
	t.false(defaultSide(entry('a', {staged: 'modified', unstaged: 'modified'})));
	t.false(defaultSide(entry('a', {unstaged: 'modified'})));
	t.false(defaultSide(entry('a', {untracked: true})));
	t.false(defaultSide(entry('a', {staged: 'added', conflicted: true})));
});

test('GIT-05 a refresh clears a selection that is no longer touched', async t => {
	const f = fixture();
	f.set(ok(status([entry('a.ts', {unstaged: 'modified', touched: true})])));
	f.controller.select('p');
	await f.flush();
	await f.controller.show('a.ts', false);
	f.controller.setFilter('touched');
	f.set(ok(status([entry('a.ts', {unstaged: 'modified'})])));
	await f.controller.refresh();
	await f.flush();
	t.is(f.controller.getState().selected, null);
	t.is(f.controller.getState().diff, null);
});

const touchedFile = (path: string) =>
	entry(path, {unstaged: 'modified', touched: true});
const on = {enabled: true, reason: null};

test('GIT-10 when the agent lines cannot be told apart the file falls back to Git with the reason', async t => {
	const f = fixture();
	f.set(ok(status([touchedFile('a.ts')], on)));
	f.controller.select('p');
	await f.flush();
	f.setAgent(async path =>
		ok({path, kind: 'fallback', reason: 'Nanocoder no longer keeps it'}),
	);
	f.calls.length = 0;
	await f.controller.show('a.ts', false);
	t.deepEqual(f.calls, ['agent:a.ts', 'diff:a.ts:false']);
	const diff = f.controller.getState().diff;
	t.is(diff?.source, 'git');
	t.is(diff?.note, 'Nanocoder no longer keeps it');
	f.setAgent(async () => fail('boom'));
	await f.controller.show('a.ts', false);
	t.is(f.controller.getState().diff?.source, 'git');
	t.truthy(f.controller.getState().diff?.note);
});
