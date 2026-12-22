import test from 'ava';
import {
	type ComposerStateService,
	createComposerStateService,
} from '@/main/composer/composer-state';
import {registerComposerHandlers} from '@/main/ipc/composer';
import {handleRequest, type Sender} from '@/main/ipc/handle-request';
import {APP_ORIGIN} from '@/main/security';
import {COMPOSER_CHANNELS, type ComposerThreadState} from '@/shared/composer';
import type {IpcResult} from '@/shared/ipc';

const projectId = '11111111-1111-4111-8111-111111111111';
const threadId = '33333333-3333-4333-8333-333333333333';
const turnId = '44444444-4444-4444-8444-444444444444';
const sender: Sender = {url: `${APP_ORIGIN}/index.html`, isMainFrame: true};

type Channel = keyof typeof COMPOSER_CHANNELS;
type Handler = (
	payload: unknown,
	source?: Sender,
) => Promise<IpcResult<unknown>>;

function fixture(service?: ComposerStateService) {
	const handlers = new Map<string, Handler>();
	registerComposerHandlers(
		(channel, schema, handler, allowedOrigins) => {
			handlers.set(channel, (payload, source = sender) =>
				handleRequest({
					sender: source,
					payload,
					schema,
					handler,
					allowedOrigins,
				}),
			);
		},
		[APP_ORIGIN],
		service,
	);
	return {
		call: (channel: Channel, payload: unknown, source?: Sender) => {
			const handler = handlers.get(COMPOSER_CHANNELS[channel]);
			if (!handler) throw new Error('Missing composer handler');
			return handler(payload, source);
		},
		channels: () => [...handlers.keys()].sort(),
	};
}

// Records each call and answers with a fixed, empty state.
function recorder() {
	const calls: Array<{channel: Channel; request: unknown}> = [];
	const empty: ComposerThreadState = {followUp: null, stashes: []};
	const record = (channel: Channel, answer: unknown) => (request: unknown) => {
		calls.push({channel, request});
		return answer;
	};
	const service = {
		get: record('get', empty),
		queueFollowUp: record('queueFollowUp', empty),
		clearFollowUp: record('clearFollowUp', empty),
		claimFollowUp: record('claimFollowUp', {claimed: false, state: empty}),
		stashDraft: record('stashDraft', empty),
		claimStash: record('claimStash', {claimed: false, state: empty}),
		consumeStash: record('consumeStash', empty),
	} as unknown as ComposerStateService;
	return {service, calls};
}

test('composer schemas refuse extra fields, bad IDs and unknown modes before the service runs', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const refusals: Array<[Channel, unknown]> = [
		['setDraftPresence', {present: true, text: 'private draft'}],
		['setDraftPresence', {present: 'true'}],
		['get', {projectId, threadId, root: '/secret'}],
		['get', {projectId: 'not-a-project', threadId}],
		['get', {projectId}],
		['clearFollowUp', {projectId, threadId, shell: '/bin/sh'}],
		[
			'queueFollowUp',
			{projectId, threadId, turnId, text: 'next', mode: 'auto'},
		],
		['claimFollowUp', {projectId, threadId, mode: 'both'}],
		['claimFollowUp', {projectId, threadId}],
		['claimFollowUp', {projectId, threadId, mode: 'auto', text: 'smuggled'}],
	];
	for (const [channel, payload] of refusals) {
		const result = await f.call(channel, payload);
		t.false(result.ok);
		if (!result.ok) t.is(result.error.code, 'VALIDATION');
	}
	t.is(recorded.calls.length, 0);
});

test('every composer handler refuses foreign origins and child frames before reading the request', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const sources: Sender[] = [
		{url: 'https://example.com/', isMainFrame: true},
		{url: `${APP_ORIGIN}/index.html`, isMainFrame: false},
	];
	const payload = {
		projectId,
		threadId,
		turnId,
		text: 'next step',
		mode: 'auto',
	};
	for (const channel of Object.keys(COMPOSER_CHANNELS) as Channel[]) {
		for (const source of sources) {
			const result = await f.call(channel, payload, source);
			t.false(result.ok);
			if (!result.ok) t.is(result.error.code, 'DENIED');
		}
	}
	t.is(recorded.calls.length, 0);
});

test('stash, claim and consume work through IPC with the real service', async t => {
	const service = createComposerStateService({
		hasThread: (project, thread) =>
			project === projectId && thread === threadId,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
	});
	const f = fixture(service);
	const text = '  exact draft \r\n';
	const stashed = await f.call('stashDraft', {projectId, threadId, text});
	t.true(stashed.ok);
	if (!stashed.ok) return;
	const [stash] = (stashed.value as ComposerThreadState).stashes;
	t.is(stash?.preview, 'exact draft');
	const claimed = await f.call('claimStash', {projectId, threadId});
	t.true(claimed.ok);
	if (!claimed.ok) return;
	const claim = claimed.value as {
		claimed: boolean;
		stashId?: string;
		claimToken?: string;
		text?: string;
	};
	t.true(claim.claimed);
	t.is(claim.stashId, stash?.id);
	t.is(claim.text, text);
	t.deepEqual(
		await f.call('consumeStash', {
			projectId,
			threadId,
			stashId: claim.stashId,
			claimToken: claim.claimToken,
		}),
		{ok: true, value: {followUp: null, stashes: []}},
	);
});
