import test from 'ava';
import {
	type ComposerStateService,
	createComposerStateService,
} from '@/main/composer/composer-state';
import {registerComposerHandlers} from '@/main/ipc/composer';
import {
	handleRequest,
	IpcFailure,
	type Sender,
} from '@/main/ipc/handle-request';
import {APP_ORIGIN} from '@/main/security';
import {
	COMPOSER_CHANNELS,
	type ComposerThreadState,
	MAX_FOLLOW_UP_LENGTH,
} from '@/shared/composer';
import type {IpcResult} from '@/shared/ipc';

const projectId = '11111111-1111-4111-8111-111111111111';
const threadId = '33333333-3333-4333-8333-333333333333';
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
	const empty: ComposerThreadState = {followUp: null};
	const record = (channel: Channel, answer: unknown) => (request: unknown) => {
		calls.push({channel, request});
		return answer;
	};
	const service = {
		get: record('get', empty),
		queueFollowUp: record('queueFollowUp', empty),
		clearFollowUp: record('clearFollowUp', empty),
		claimFollowUp: record('claimFollowUp', {claimed: false, state: empty}),
	} as unknown as ComposerStateService;
	return {service, calls};
}

test('composer schemas refuse extra fields, bad IDs and unknown modes before the service runs', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const refusals: Array<[Channel, unknown]> = [
		['get', {projectId, threadId, root: '/secret'}],
		['get', {projectId: 'not-a-project', threadId}],
		['get', {projectId}],
		['clearFollowUp', {projectId, threadId, shell: '/bin/sh'}],
		['queueFollowUp', {projectId, threadId, text: 'next', mode: 'auto'}],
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

test('queued text is trimmed, and blank or too long text is refused before the service runs', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const tooLong = 'x'.repeat(MAX_FOLLOW_UP_LENGTH + 1);
	for (const text of ['', ' ', '\n\t  ', tooLong, ` ${tooLong}`]) {
		const result = await f.call('queueFollowUp', {projectId, threadId, text});
		t.false(result.ok);
		if (!result.ok) t.is(result.error.code, 'VALIDATION');
	}
	t.is(recorded.calls.length, 0);

	const trimmed = await f.call('queueFollowUp', {
		projectId,
		threadId,
		text: '  next step\n',
	});
	t.true(trimmed.ok);
	t.deepEqual(recorded.calls[0]?.request, {
		projectId,
		threadId,
		text: 'next step',
	});

	const longest = `  ${'x'.repeat(MAX_FOLLOW_UP_LENGTH)}  `;
	t.true(
		(await f.call('queueFollowUp', {projectId, threadId, text: longest})).ok,
	);
	const longRequest = recorded.calls[1]?.request as {text: string};
	t.is(longRequest.text.length, MAX_FOLLOW_UP_LENGTH);
});

test('claimFollowUp passes auto and manual through unchanged', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	t.true(
		(await f.call('claimFollowUp', {projectId, threadId, mode: 'auto'})).ok,
	);
	t.true(
		(await f.call('claimFollowUp', {projectId, threadId, mode: 'manual'})).ok,
	);
	t.deepEqual(
		recorded.calls.map(call => call.request),
		[
			{projectId, threadId, mode: 'auto'},
			{projectId, threadId, mode: 'manual'},
		],
	);
});

test('every composer handler refuses foreign origins and child frames before reading the request', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const sources: Sender[] = [
		{url: 'https://example.com/', isMainFrame: true},
		{url: `${APP_ORIGIN}/index.html`, isMainFrame: false},
	];
	const payload = {projectId, threadId, text: 'next step', mode: 'auto'};
	for (const channel of Object.keys(COMPOSER_CHANNELS) as Channel[]) {
		for (const source of sources) {
			const result = await f.call(channel, payload, source);
			t.false(result.ok);
			if (!result.ok) t.is(result.error.code, 'DENIED');
		}
	}
	t.is(recorded.calls.length, 0);
});

test('composer handlers without a service answer UNAVAILABLE', async t => {
	const result = await fixture().call('get', {projectId, threadId});
	t.false(result.ok);
	if (!result.ok) {
		t.is(result.error.code, 'UNAVAILABLE');
		t.is(result.error.message, 'The composer is unavailable');
	}
});

test('unexpected service errors return a generic failure with no message or log line', async t => {
	const service = {
		queueFollowUp: () => {
			throw new Error('draft text leaked');
		},
	} as unknown as ComposerStateService;
	const logged: unknown[][] = [];
	const originalError = console.error;
	console.error = (...args: unknown[]) => {
		logged.push(args);
	};
	const result = await fixture(service)
		.call('queueFollowUp', {projectId, threadId, text: 'next step'})
		.finally(() => {
			console.error = originalError;
		});
	t.false(result.ok);
	if (!result.ok) {
		t.is(result.error.code, 'UNAVAILABLE');
		t.is(result.error.message, 'The composer request could not finish');
		t.false(result.error.message.includes('leaked'));
	}
	t.deepEqual(logged, []);
});

test('service refusals keep their code and message through IPC', async t => {
	const service = {
		claimFollowUp: () => {
			throw new IpcFailure('BUSY', 'Another thread in this project is running');
		},
	} as unknown as ComposerStateService;
	const result = await fixture(service).call('claimFollowUp', {
		projectId,
		threadId,
		mode: 'auto',
	});
	t.false(result.ok);
	if (!result.ok) {
		t.is(result.error.code, 'BUSY');
		t.is(result.error.message, 'Another thread in this project is running');
	}
});

test('the composer registers its five channels', t => {
	t.deepEqual(fixture(recorder().service).channels(), [
		'composer:claim-follow-up',
		'composer:clear-follow-up',
		'composer:get',
		'composer:hold-follow-up',
		'composer:queue-follow-up',
	]);
});

test('queue, read, claim, hold and clear work through IPC with the real service', async t => {
	const running = new Set<string>();
	const service = createComposerStateService({
		hasThread: (project, thread) =>
			project === projectId && thread === threadId,
		isThreadMutable: () => true,
		activeTurnId: () => (running.has(threadId) ? 'turn-1' : null),
		isProjectBusy: (project, exclude) =>
			project === projectId && [...running].some(id => id !== exclude),
	});
	const f = fixture(service);
	const armed: ComposerThreadState = {
		followUp: {text: 'next step', status: 'armed'},
	};
	running.add(threadId);
	t.deepEqual(
		await f.call('queueFollowUp', {projectId, threadId, text: ' next step '}),
		{ok: true, value: armed},
	);
	t.deepEqual(await f.call('get', {projectId, threadId}), {
		ok: true,
		value: armed,
	});
	t.deepEqual(
		await f.call('claimFollowUp', {projectId, threadId, mode: 'auto'}),
		{ok: true, value: {claimed: false, state: armed}},
	);
	service.onTurnEndedNatural(projectId, threadId, 'turn-1');
	running.delete(threadId);
	const claimed = await f.call('claimFollowUp', {
		projectId,
		threadId,
		mode: 'auto',
	});
	t.true(claimed.ok);
	if (claimed.ok) {
		const value = claimed.value as {
			claimed: boolean;
			text?: string;
			claimToken?: string;
			state: ComposerThreadState;
		};
		t.true(value.claimed);
		t.is(value.text, 'next step');
		t.truthy(value.claimToken);
		t.deepEqual(value.state, armed);
	}
	t.deepEqual(await f.call('holdFollowUp', {projectId, threadId}), {
		ok: true,
		value: {followUp: {text: 'next step', status: 'held'}},
	});
	t.deepEqual(await f.call('clearFollowUp', {projectId, threadId}), {
		ok: true,
		value: {followUp: null},
	});
});
