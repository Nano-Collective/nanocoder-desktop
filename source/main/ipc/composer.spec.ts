import test from 'ava';
import {
	type ComposerStateService,
	createComposerStateService,
} from '@/main/composer/composer-state';
import {createMarkdownQuoteMatcher} from '@/main/composer/markdown-text';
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
	MAX_CITATION_COMMENT_LENGTH,
	MAX_CITATION_QUOTE_LENGTH,
	MAX_CITATIONS_PER_THREAD,
	MAX_FOLLOW_UP_LENGTH,
	MAX_STASH_LENGTH,
	type QueuedFollowUp,
} from '@/shared/composer';
import type {IpcResult} from '@/shared/ipc';

const projectId = '11111111-1111-4111-8111-111111111111';
const threadId = '33333333-3333-4333-8333-333333333333';
const citationId = '66666666-6666-4666-8666-666666666666';
const stashId = '77777777-7777-4777-8777-777777777777';
const sender: Sender = {url: `${APP_ORIGIN}/index.html`, isMainFrame: true};

const markdownQuoteHost = {
	matches: async ({markdown, quote}: {markdown: string; quote: string}) =>
		createMarkdownQuoteMatcher(markdown).matchesAsync(quote),
	clearThread: () => {},
	clearProject: () => {},
	dispose: () => {},
};

type Channel = keyof typeof COMPOSER_CHANNELS;
type Handler = (
	payload: unknown,
	source?: Sender,
) => Promise<IpcResult<unknown>>;

function withFollowUp(followUp: QueuedFollowUp | null): ComposerThreadState {
	return {followUp, citations: [], stashes: []};
}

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
	const empty = withFollowUp(null);
	const record = (channel: Channel, answer: unknown) => (request: unknown) => {
		calls.push({channel, request});
		return answer;
	};
	const service = {
		get: record('get', empty),
		queueFollowUp: record('queueFollowUp', empty),
		clearFollowUp: record('clearFollowUp', empty),
		holdFollowUp: record('holdFollowUp', empty),
		claimFollowUp: record('claimFollowUp', {claimed: false, state: empty}),
		addCitation: record('addCitation', empty),
		addCitationAsync: record('addCitation', empty),
		removeCitation: record('removeCitation', empty),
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

test('the composer registers its ten channels', t => {
	t.deepEqual(fixture(recorder().service).channels(), [
		'composer:add-citation',
		'composer:claim-follow-up',
		'composer:claim-stash',
		'composer:clear-follow-up',
		'composer:consume-stash',
		'composer:get',
		'composer:hold-follow-up',
		'composer:queue-follow-up',
		'composer:remove-citation',
		'composer:stash-draft',
	]);
});

test('queue, read, claim, hold and clear work through IPC with the real service', async t => {
	const running = new Set<string>();
	const service = createComposerStateService({
		markdownQuoteHost,
		hasThread: (project, thread) =>
			project === projectId && thread === threadId,
		isThreadMutable: () => true,
		activeTurnId: () => (running.has(threadId) ? 'turn-1' : null),
		isProjectBusy: (project, exclude) =>
			project === projectId && [...running].some(id => id !== exclude),
		getAssistantMessage: () => 'alpha',
	});
	const f = fixture(service);
	const armed = withFollowUp({text: 'next step', status: 'armed'});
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
		value: withFollowUp({text: 'next step', status: 'held'}),
	});
	t.deepEqual(await f.call('clearFollowUp', {projectId, threadId}), {
		ok: true,
		value: withFollowUp(null),
	});
});

test('citation and stash schemas refuse bad input before the service runs', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const refusals: Array<[Channel, unknown]> = [
		[
			'addCitation',
			{projectId, threadId, rowKey: 'message-1', quote: 'alpha', root: '/x'},
		],
		['addCitation', {projectId, threadId, quote: 'alpha'}],
		['addCitation', {projectId, threadId, rowKey: ' ', quote: 'alpha'}],
		[
			'addCitation',
			{projectId, threadId, rowKey: 'x'.repeat(513), quote: 'alpha'},
		],
		['addCitation', {projectId, threadId, rowKey: 'message-1', quote: ''}],
		[
			'addCitation',
			{projectId, threadId, rowKey: 'message-1', quote: ' \n\t '},
		],
		[
			'addCitation',
			{
				projectId,
				threadId,
				rowKey: 'message-1',
				quote: 'x'.repeat(MAX_CITATION_QUOTE_LENGTH + 1),
			},
		],
		[
			'addCitation',
			{
				projectId,
				threadId,
				rowKey: 'message-1',
				quote: 'alpha',
				comment: 'x'.repeat(MAX_CITATION_COMMENT_LENGTH + 1),
			},
		],
		[
			'addCitation',
			{
				projectId,
				threadId,
				rowKey: 'assistant:0',
				quote: 'alpha',
				comment: 'line 1\nline 2',
			},
		],
		[
			'addCitation',
			{projectId, threadId, rowKey: 'message-1', quote: 'alpha', comment: 42},
		],
		['removeCitation', {projectId, threadId}],
		['removeCitation', {projectId, threadId, citationId: 'not-a-uuid'}],
		['removeCitation', {projectId, threadId, citationId, quote: 'alpha'}],
		['stashDraft', {projectId, threadId, text: ''}],
		['stashDraft', {projectId, threadId, text: ' \n\t '}],
		[
			'stashDraft',
			{projectId, threadId, text: 'x'.repeat(MAX_STASH_LENGTH + 1)},
		],
		['stashDraft', {projectId, threadId, text: 'draft', preview: 'forged'}],
		['claimStash', {projectId, threadId, stashId: 'not-a-uuid'}],
		['claimStash', {projectId, threadId, text: 'draft'}],
		['consumeStash', {projectId, threadId, stashId}],
		['consumeStash', {projectId, threadId, stashId, claimToken: 'not-a-uuid'}],
	];
	for (const [channel, payload] of refusals) {
		const result = await f.call(channel, payload);
		t.false(result.ok);
		if (!result.ok) t.is(result.error.code, 'VALIDATION');
	}
	t.is(recorded.calls.length, 0);
});

test('valid citation and stash input reaches the service as sent', async t => {
	const recorded = recorder();
	const f = fixture(recorded.service);
	const passage = '  the passage\n';
	t.true(
		(
			await f.call('addCitation', {
				projectId,
				threadId,
				rowKey: ' message-1 ',
				quote: passage,
				comment: '  why  ',
			})
		).ok,
	);
	t.true(
		(
			await f.call('addCitation', {
				projectId,
				threadId,
				rowKey: 'message-2',
				quote: 'x'.repeat(MAX_CITATION_QUOTE_LENGTH),
				comment: 'y'.repeat(MAX_CITATION_COMMENT_LENGTH),
			})
		).ok,
	);
	t.true(
		(await f.call('removeCitation', {projectId, threadId, citationId})).ok,
	);
	t.true(
		(await f.call('stashDraft', {projectId, threadId, text: '  draft  '})).ok,
	);
	t.true((await f.call('claimStash', {projectId, threadId})).ok);
	t.true((await f.call('claimStash', {projectId, threadId, stashId})).ok);
	t.true(
		(
			await f.call('consumeStash', {
				projectId,
				threadId,
				stashId,
				claimToken: citationId,
			})
		).ok,
	);
	t.deepEqual(
		recorded.calls.map(call => call.channel),
		[
			'addCitation',
			'addCitation',
			'removeCitation',
			'stashDraft',
			'claimStash',
			'claimStash',
			'consumeStash',
		],
	);
	t.deepEqual(recorded.calls[0]?.request, {
		projectId,
		threadId,
		rowKey: 'message-1',
		quote: passage,
		comment: '  why  ',
	});
	t.deepEqual(recorded.calls[3]?.request, {
		projectId,
		threadId,
		text: '  draft  ',
	});
	t.deepEqual(recorded.calls[5]?.request, {projectId, threadId, stashId});
});

test('citation and stash channels answer UNAVAILABLE without a service', async t => {
	const result = await fixture().call('addCitation', {
		projectId,
		threadId,
		rowKey: 'message-1',
		quote: 'alpha',
	});
	t.false(result.ok);
	if (!result.ok) {
		t.is(result.error.code, 'UNAVAILABLE');
		t.is(result.error.message, 'The composer is unavailable');
	}
});

test('unexpected citation or stash errors return a generic failure with no passage text', async t => {
	const service = {
		addCitationAsync: async () => {
			throw new Error('quoted passage leaked');
		},
		stashDraft: () => {
			throw new Error('stashed passage leaked');
		},
	} as unknown as ComposerStateService;
	const logged: unknown[][] = [];
	const originalError = console.error;
	console.error = (...args: unknown[]) => {
		logged.push(args);
	};
	const results = await Promise.all([
		fixture(service).call('addCitation', {
			projectId,
			threadId,
			rowKey: 'assistant:0',
			quote: 'quoted passage leaked',
		}),
		fixture(service).call('stashDraft', {
			projectId,
			threadId,
			text: 'stashed passage leaked',
		}),
	]).finally(() => {
		console.error = originalError;
	});
	for (const result of results) {
		t.false(result.ok);
		if (!result.ok) {
			t.is(result.error.code, 'UNAVAILABLE');
			t.is(result.error.message, 'The composer request could not finish');
			t.false(result.error.message.includes('leaked'));
		}
	}
	t.deepEqual(logged, []);
});

test('citation and stash refusals keep their codes through IPC', async t => {
	const viewOnly = createComposerStateService({
		markdownQuoteHost,
		hasThread: (project, thread) =>
			project === projectId && thread === threadId,
		isThreadMutable: () => false,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: () => 'alpha',
	});
	const denied = await fixture(viewOnly).call('addCitation', {
		projectId,
		threadId,
		rowKey: 'message-1',
		quote: 'alpha',
	});
	t.false(denied.ok);
	if (!denied.ok) {
		t.is(denied.error.code, 'DENIED');
		t.is(denied.error.message, 'This thread is view-only');
	}
});

test('citations and stashes work through IPC with the real service', async t => {
	const service = createComposerStateService({
		markdownQuoteHost,
		hasThread: (project, thread) =>
			project === projectId && thread === threadId,
		isThreadMutable: () => true,
		activeTurnId: () => null,
		isProjectBusy: () => false,
		getAssistantMessage: () => 'alpha',
	});
	const f = fixture(service);
	const added = await f.call('addCitation', {
		projectId,
		threadId,
		rowKey: 'message-1',
		quote: 'alpha',
		comment: '  note  ',
	});
	t.true(added.ok);
	if (!added.ok) return;
	const [citation] = (added.value as ComposerThreadState).citations;
	t.deepEqual(citation, {
		id: citation.id,
		rowKey: 'message-1',
		quote: 'alpha',
		comment: 'note',
	});
	t.deepEqual(
		await f.call('removeCitation', {
			projectId,
			threadId,
			citationId: citation.id,
		}),
		{ok: true, value: withFollowUp(null)},
	);

	const stashed = await f.call('stashDraft', {
		projectId,
		threadId,
		text: 'first line\nsecond line',
	});
	t.true(stashed.ok);
	if (!stashed.ok) return;
	const [stash] = (stashed.value as ComposerThreadState).stashes;
	t.is(stash.preview, 'first line');
	const claimed = await f.call('claimStash', {
		projectId,
		threadId,
		stashId: stash.id,
	});
	t.true(claimed.ok);
	if (!claimed.ok) return;
	const claimedValue = claimed.value as {
		claimed: true;
		stashId: string;
		claimToken: string;
		text: string;
		state: ComposerThreadState;
	};
	t.true(claimedValue.claimed);
	t.is(claimedValue.stashId, stash.id);
	t.is(claimedValue.text, 'first line\nsecond line');
	t.is(claimedValue.state.stashes.length, 1);
	t.deepEqual(
		await f.call('consumeStash', {
			projectId,
			threadId,
			stashId: claimedValue.stashId,
			claimToken: claimedValue.claimToken,
		}),
		{
			ok: true,
			value: withFollowUp(null),
		},
	);

	for (let index = 0; index < MAX_CITATIONS_PER_THREAD; index++) {
		await f.call('addCitation', {
			projectId,
			threadId,
			rowKey: `message-${index}`,
			quote: 'alpha',
		});
	}
	const full = await f.call('addCitation', {
		projectId,
		threadId,
		rowKey: 'message-extra',
		quote: 'alpha',
	});
	t.false(full.ok);
	if (!full.ok) {
		t.is(full.error.code, 'LIMIT');
		t.is(full.error.message, 'Too many citations are attached to this thread');
	}
});
