import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	ConnectedConversationStream,
	ConversationStream,
} from '@/renderer/conversation-stream';
import {
	applyEvents,
	emptyTranscript,
	type TranscriptItem,
} from '@/renderer/transcript';

const render = (
	items: TranscriptItem[],
	running = false,
	showTokenUsage = true,
) =>
	renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {...emptyTranscript, items},
			running,
			showTokenUsage,
			children: createElement('p', null, 'approval slot fixture'),
		}),
	);

test('a long resumed history renders one row per message and no agent label (PERF-03)', t => {
	const items = Array.from({length: 200}, (_, index): TranscriptItem[] => [
		{kind: 'user', text: `question ${index}`},
		{kind: 'agent', text: `answer ${index}`},
	]).flat();
	const html = render(items);
	t.is(html.match(/gate-message-user/g)?.length, 200);
	t.is(html.match(/gate-message-agent/g)?.length, 200);
	t.false(html.includes('stream-author-agent'));
});

test('user and assistant rows expose copy controls without changing message text or composer labels', t => {
	const first = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{kind: 'user', text: 'original user text', rowId: 'user-row'},
					{kind: 'agent', text: 'original **agent** text', rowId: 'agent-row'},
				],
			},
			running: false,
			onCopy: async () => true,
		}),
	);
	t.is(first.match(/aria-label="copy text"/g)?.length, 2);
	t.false(first.includes('aria-label="copy message"'));
	t.false(first.includes('>copy<'));
});

test('CHAT-05 only a settled answer has a footer, including responses split across message IDs', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: 'prompt'},
		{kind: 'agent', text: 'Checking', at: 1000},
		{
			kind: 'tool',
			id: 't',
			status: 'failed',
			title: 'Read file',
			details: {output: 'error'},
		},
		{kind: 'agent', text: 'Trying again', at: 1500},
		{kind: 'tool', id: 's', status: 'completed', title: 'Retry'},
		{kind: 'agent', text: 'First part', messageId: 'first', at: 2000},
		{
			kind: 'agent',
			text: '~~~sh\npnpm start\n~~~',
			messageId: 'last',
			at: 3000,
		},
	];
	const draw = (running: boolean) =>
		renderToStaticMarkup(
			createElement(ConversationStream, {
				transcript: {...emptyTranscript, items},
				running,
				onCopy: async () => true,
			}),
		);
	const live = draw(true);
	t.is(live.match(/aria-label="copy text"/g)?.length, 1);
	t.false(live.includes('aria-label="copy code"'));
	t.false(live.includes('stream-time'));
	t.false(live.includes('<details open'));
	const settled = draw(false);
	t.is(settled.match(/aria-label="copy text"/g)?.length, 2);
	t.is(settled.match(/class="stream-time"/g)?.length, 1);
	t.true(settled.includes('aria-label="copy code"'));
	t.false(settled.includes('<details open'));
	t.false(
		settled
			.slice(
				settled.indexOf('class="stream-work"'),
				settled.indexOf('First part'),
			)
			.includes('stream-message-actions'),
	);
});

test('empty streaming rows have no copy action and attachment summaries remain separate display text', t => {
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{
						kind: 'user',
						text: 'original',
						attachmentSummary: ['attached: fixture.ts'],
					},
					{kind: 'agent', text: ''},
				],
			},
			running: true,
			onCopy: async () => true,
		}),
	);
	t.is(html.match(/aria-label="copy text"/g)?.length, 1);
	t.regex(
		html,
		/<div class="stream-plain" data-find-id="[^"]+">original<\/div>/,
	);
	t.true(html.includes('>attached: fixture.ts</li>'));
});

test('CHAT-05 sent attachments are typed static items and literal attachment prose stays in the message', t => {
	const html = render([
		{
			kind: 'user',
			text: 'attached: not-a-file.pdf',
			attachmentSummary: [
				{name: 'report.pdf', mimeType: 'application/pdf'},
				{name: 'notes.txt', mimeType: 'text/plain'},
				{name: 'fixture.ts', mimeType: 'text/plain'},
				{name: 'diagram.jpg', mimeType: 'image/png'},
				{name: 'unknown'},
				'browser page: localhost',
				'review comment: src/a.ts:1-2',
			],
		},
		{kind: 'user', text: '', attachmentSummary: [{name: 'notes.txt'}]},
	]);
	t.regex(html, /data-find-id="[^"]+">attached: not-a-file\.pdf<\/div>/);
	t.is(html.match(/aria-label="Attachments"/g)?.length, 2);
	t.is(html.match(/class="stream-file"/g)?.length, 6);
	for (const label of ['PDF', 'Text file', 'Code', 'Image', 'File'])
		t.true(html.includes(`>${label}</span>`), label);
	t.true(html.includes('>browser page: localhost</li>'));
	t.true(html.includes('>review comment: src/a.ts:1-2</li>'));
	t.notRegex(html, /<(?:button|a|img)\b/);
	t.notRegex(html, /data-find-id="[^"]+"><\/div>/);
});

test('CHAT-05 replayed attachment chunks keep copy text but render only the actual prose and file tiles', t => {
	const messageId = 'fixture-user';
	const transcript = applyEvents(emptyTranscript, [
		{type: 'user', messageId, text: 'Compare '},
		{
			type: 'user',
			messageId,
			text: '[resource: report.pdf (not opened)]',
			displayText: '',
			attachmentSummary: [{name: 'report.pdf'}],
		},
		{type: 'user', messageId, text: 'and '},
		{
			type: 'user',
			messageId,
			text: '[image not displayed]',
			displayText: '',
			attachmentSummary: [{name: 'Image', mimeType: 'image/png'}],
		},
		{type: 'user', messageId, text: 'these notes.'},
	]);
	t.like(transcript.items[0], {
		text: 'Compare [resource: report.pdf (not opened)]and [image not displayed]these notes.',
		displayText: 'Compare and these notes.',
	});
	const html = render(transcript.items);
	t.regex(html, /data-find-id="[^"]+">Compare and these notes\.<\/div>/);
	t.false(html.includes('[image not displayed]'));
	t.false(html.includes('(not opened)]'));
	t.is(html.match(/class="stream-file"/g)?.length, 2);
});

test('reported token and cost metadata show, with no agent label (CHAT-05 CHAT-19)', t => {
	const html = render([
		{kind: 'user', text: 'question'},
		{
			kind: 'agent',
			text: '# answer',
			metadata: {usage: {totalTokens: 20, cost: 0.01}},
		},
	]);
	t.false(html.includes('stream-author'));
	t.false(html.includes('>Nanocoder<'));
	t.true(html.includes('+20 tok'));
	t.true(html.includes('reported cost: 0.01'));
	t.true(html.includes('<h1>answer</h1>'));
	t.true(html.includes('approval slot fixture'));
	const absent = render([{kind: 'agent', text: 'no usage reported'}]);
	t.false(absent.includes('stream-token-chip'));
	t.false(absent.includes('reported context:'));
});

test('reported usage and turn details are hidden unless the setting is on', t => {
	const transcript = applyEvents(emptyTranscript, [
		{type: 'user', text: 'question'},
		{type: 'text', text: 'answer'},
		{type: 'metadata', metadata: {usage: {totalTokens: 17, cost: 0.02}}},
		{type: 'user', text: 'next'},
		{type: 'tool', id: 'tool', status: 'failed'},
		{type: 'metadata', metadata: {usage: {totalTokens: 31}, outcome: 'failed'}},
	]);
	const hidden = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript,
			running: false,
		}),
	);
	t.false(hidden.includes('stream-reported'));
	t.false(hidden.includes('turn details'));
	t.false(hidden.includes('reported cost'));
	t.true(hidden.includes('answer'));
	const shown = render(transcript.items);
	t.true(shown.includes('+17 tok'));
	t.true(shown.includes('reported cost: 0.02'));
	t.true(shown.includes('turn details'));
});

test('assistant-less turns show reported usage in their own turn row (CHAT-19)', t => {
	const transcript = applyEvents(emptyTranscript, [
		{type: 'user', text: 'first question'},
		{type: 'text', text: 'settled answer'},
		{
			type: 'metadata',
			metadata: {usage: {totalTokens: 17}, outcome: 'completed'},
		},
		{type: 'user', text: 'next question'},
		{type: 'tool', id: 'next-tool', status: 'failed'},
		{
			type: 'metadata',
			metadata: {usage: {totalTokens: 31}, outcome: 'failed'},
		},
	]);
	const html = render(transcript.items);
	t.regex(
		html,
		/<li class="gate-message-agent"[^>]*>(?:(?!<\/li>).)*\+17 tok(?:(?!<\/li>).)*completed(?:(?!<\/li>).)*settled answer(?:(?!<\/li>).)*<\/li>/,
	);
	t.regex(
		html,
		/<li class="gate-message-turn-metadata"[^>]*>(?:(?!<\/li>).)*turn details(?:(?!<\/li>).)*\+31 tok(?:(?!<\/li>).)*failed(?:(?!<\/li>).)*<\/li>/,
	);
	t.notRegex(
		html,
		/<li class="gate-message-agent"[^>]*>(?:(?!<\/li>).)*\+31 tok/,
	);
});

test('a cursor belongs only to the currently streaming last agent message (CHAT-05)', t => {
	const agent: TranscriptItem = {kind: 'agent', text: 'answer', at: 10000};
	t.false(render([agent], true).includes('stream-message-actions'));
	t.true(render([agent], true).includes('stream-cursor'));
	t.false(render([agent]).includes('stream-cursor'));
	t.false(
		render(
			[agent, {kind: 'tool', id: 't', title: 'tool', status: 'in_progress'}],
			true,
		).includes('stream-cursor'),
	);
});

test('reasoning has its own label and tool details expand through native disclosure (CHAT-05)', t => {
	const html = render(
		[
			{kind: 'thought', text: 'reasoning fixture'},
			{
				kind: 'tool',
				id: 't',
				title: 'fixture tool',
				status: 'in_progress',
				details: {
					input: '<script>fixture</script>',
					content: ['fixture result'],
				},
			},
		],
		true,
	);
	t.true(html.includes('stream-reasoning'));
	t.true(html.includes('reasoning fixture'));
	t.true(html.includes('<details'));
	t.true(html.includes('<summary'));
	t.true(html.includes('stream-action-icon'));
	t.true(html.includes('running'));
	t.true(html.includes('&lt;script&gt;fixture&lt;/script&gt;'));
	t.notRegex(html, /<script\b/i);
});

test('tool status always has a word and an action icon (CHAT-05)', t => {
	for (const status of ['completed', 'failed', 'pending']) {
		const html = render(
			[{kind: 'tool', id: 't', title: 'fixture tool', status}],
			true,
		);
		t.true(html.includes('stream-action-icon'));
		t.true(html.includes(status));
	}
});

test('approval without a reported result has one spoken tool outcome', t => {
	const html = render([
		{
			kind: 'tool',
			id: 'approved',
			title: 'inspect file',
			status: 'completed',
			approvalOnly: true,
		},
	]);
	t.true(html.includes('approved · execution result not reported'));
	t.false(html.includes('>completed<'));
});

test('CHAT-05 plan steps keep their order and expose status and priority without duplicate markers', t => {
	const plan: TranscriptItem = {
		kind: 'plan',
		id: null,
		content: {
			kind: 'items',
			entries: [
				{content: 'Read the report', status: 'completed', priority: 'high'},
				{
					content: 'Check the layout',
					status: 'in_progress',
					priority: 'medium',
				},
				{content: 'Verify the fix', status: 'pending', priority: 'low'},
			],
		},
	};
	const active = render([{kind: 'user', text: 'Check the issue'}, plan], true);
	t.true(active.includes('<ol class="stream-plan"'));
	t.is(active.match(/aria-current="step"/g)?.length, 1);
	t.true(active.includes('in progress, medium priority'));
	t.false(active.includes(' · medium'));
	t.notRegex(active, /[●○◌]/);
	t.false(render([plan]).includes('aria-current="step"'));
});

test('subagent and file-plan rows are inert truthful display, not child capabilities (ACP-12)', t => {
	const html = render([
		{kind: 'subagent', id: 'child', title: 'fixture child', state: null},
		{
			kind: 'plan',
			id: 'p',
			content: {kind: 'file', uri: 'file:///fixture/plan.md'},
		},
	]);
	t.true(html.includes('fixture child'));
	t.true(html.includes('state not reported'));
	t.true(html.includes('plan file not opened'));
	t.notRegex(html, /<button|<a\b|\shref=|\ssrc=/);
	t.false(html.includes('stop whole turn'));
});

test('context is shown only from an actual usage_update, never turn token totals (CHAT-19)', t => {
	const transcript = applyEvents(emptyTranscript, [
		{
			type: 'context',
			used: 12,
			size: 100,
			cost: {amount: 0.5, currency: 'USD'},
		},
	]);
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {transcript, running: false}),
	);
	t.false(html.includes('role="progressbar"'));
	t.true(html.includes('reported context: 12 / 100 tokens'));
	t.true(html.includes('session cost: 0.5 USD'));
});

test('finished reasoning and completed tools fold while reported failures start open', t => {
	const html = render([
		{kind: 'thought', text: 'finished reasoning fixture'},
		{
			kind: 'tool',
			id: 'done',
			title: 'done',
			status: 'completed',
			details: {output: 'routine output'},
		},
		{
			kind: 'tool',
			id: 'bad',
			title: 'bad',
			status: 'failed',
			details: {output: 'reported failure'},
		},
	]);
	t.regex(html, /<details class="stream-reasoning">/);
	t.regex(html, /<details open="">/);
	t.true(html.includes('reported failure'));
	t.true(html.includes('routine output'));
});

test('the agent footer shows the message time before copy, with no agent label (A2 C-22 C-23 C-28)', t => {
	const at = new Date(2026, 9, 31, 10, 42).getTime();
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{kind: 'user', text: 'question', at},
					{kind: 'thought', text: 'thinking'},
					{
						kind: 'tool',
						id: 't',
						title: 'src/export.ts',
						status: 'completed',
						toolKind: 'read',
					},
					{kind: 'agent', text: 'answer', at: at + 5000},
				],
			},
			running: false,
			onCopy: async () => true,
			now: () => new Date(2026, 9, 31, 12, 0).getTime(),
		}),
	);
	t.false(html.includes('stream-author-agent'));
	t.regex(
		html,
		/<li class="gate-message-agent"[^>]*>(?:(?!<\/li>).)*<div class="stream-message-actions"><time class="stream-time" dateTime="[^"]+">10:42 AM<\/time><button[^>]*aria-label="copy text"/,
	);
	t.true(html.includes('today · 10:42'));
	t.false(html.includes('you <time'));
	t.true(html.includes('stream-author"><time'));
	t.true(html.includes('reasoning · reported by Nanocoder'));
});

test('untimed history omits the day label and times (A2)', t => {
	const html = render([
		{kind: 'user', text: 'old question'},
		{kind: 'agent', text: 'old answer'},
	]);
	t.false(html.includes('saved history'));
	t.false(html.includes('stream-day-label'));
	t.false(html.includes('<time'));
});

test('a failed turn shows the supplied notice in place of the failure row (B-32 B-33)', t => {
	const notice = createElement('p', null, 'notice fixture');
	const withNotice = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{kind: 'user', text: 'question'},
					{kind: 'failure', text: 'stopped'},
				],
			},
			running: false,
			failureNotice: notice,
		}),
	);
	t.true(withNotice.includes('notice fixture'));
	t.false(withNotice.includes('failed turn: stopped'));
	t.true(
		render([{kind: 'failure', text: 'stopped'}]).includes(
			'failed turn: stopped',
		),
	);
});

test('the stop reason stays in a data attribute and shows a line only when it is not end_turn (C-26)', t => {
	const agent = {
		...emptyTranscript,
		items: [{kind: 'agent' as const, text: 'done'}],
	};
	const normal = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: agent,
			running: false,
			stopReason: 'end_turn',
		}),
	);
	t.true(normal.includes('data-stop-reason="end_turn"'));
	t.false(normal.includes('stream-turn-note'));
	t.false(normal.includes('turn ended'));
	const interrupted = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: agent,
			running: false,
			stopReason: 'cancelled',
		}),
	);
	t.true(interrupted.includes('turn interrupted'));
});

test('CHAT-05 a burst of searches shows just the latest lookup and keeps failure counts', t => {
	const search = {
		kind: 'tool' as const,
		id: 'first',
		title: 'search_file_contents: source/main (explore)',
		status: 'completed',
		approvalOnly: true as const,
		details: {output: 'earlier output'},
	};
	const next = {
		...search,
		id: 'next',
		title: 'find_files: docs',
		status: 'in_progress',
	};
	const html = render(
		[
			search,
			{
				...search,
				id: 'read',
				title: 'read_file: main.ts (explore)',
				status: 'failed',
			},
			next,
		],
		true,
	);
	t.is(html.match(/class="stream-tool-group"/g)?.length, 1);
	t.true(html.includes('Search docs'));
	t.true(html.includes('3 calls'));
	t.true(html.includes('1 failed'));
	t.false(html.includes('earlier output'));
	const settled = render([search, {...next, status: 'completed'}]);
	t.true(settled.includes('2 searches'));
	t.false(settled.includes('Search docs'));
	const batch = render(
		[
			search,
			{...search, id: 'subagent:git', title: 'git_diff (explore)'},
			{
				...search,
				id: 'subagent:read',
				approvalOnly: undefined,
				title: 'read_file: path.ts (review)',
				status: 'failed',
			},
			{
				...search,
				id: 'subagent:find',
				title: 'find_files (explore)',
				toolKind: 'search',
			},
		],
		true,
	);
	t.true(batch.includes('4 calls'));
	t.true(batch.includes('Find files'));
	t.false(batch.includes('earlier output'));
	for (const boundary of [
		{kind: 'agent' as const, text: 'update'},
		{...search, id: 'pending', status: 'pending'},
		{...search, id: 'shell', title: 'execute_bash: test', toolKind: 'execute'},
	]) {
		const split = render([search, boundary, next], true);
		t.true(split.includes('earlier output'));
		t.true(split.includes('approved · output received'));
		t.true(split.includes('Search docs'));
		t.false(split.includes('2 searches'));
	}
});

test('CHAT-05 only uninterrupted successful tools fold, with accurate file counts', t => {
	const read = (
		id: string,
		path: string,
	): Extract<TranscriptItem, {kind: 'tool'}> => ({
		kind: 'tool',
		id,
		title: 'read ' + path,
		status: 'completed',
		toolKind: 'read',
		details: {locations: [{path}]},
	});
	const a = read('a', 'a.ts');
	const b = read('b', 'b.ts');
	const html = render([
		a,
		b,
		{...b, id: 'error', status: 'failed'},
		read('c', 'c.ts'),
		read('d', 'c.ts'),
	]);
	t.is(html.match(/class="stream-tool-group"/g)?.length, 2);
	t.true(html.includes('Read 2 files'));
	t.true(html.includes('2 reads'));
	t.false(html.includes('Read 1 file'));
	t.regex(
		html,
		/<\/ol><\/details><\/li><li [^>]*data-status="failed"><details open/,
	);
	t.false(
		render([a, {...b, approvalOnly: true}, a]).includes('stream-tool-group'),
	);
	t.false(
		render([a, {kind: 'agent', text: 'update'}, b]).includes(
			'stream-tool-group',
		),
	);
	t.false(
		render([a, {...b, toolKind: 'execute'}]).includes('stream-tool-group'),
	);
	t.false(render([a, {...b, toolKind: 'edit'}]).includes('stream-tool-group'));
});

test('CHAT-05 completed work folds per prompt, keeping final Markdown and later live work outside', t => {
	const user: TranscriptItem = {kind: 'user', text: 'question'};
	const tool: TranscriptItem = {
		kind: 'tool',
		id: 'read',
		title: 'Read file',
		status: 'failed',
		details: {output: 'retry this file'},
	};
	const agent: TranscriptItem = {
		kind: 'agent',
		text: '**Answer**',
		metadata: {durationMs: 62450, outcome: 'completed'},
	};
	const turn: TranscriptItem[] = [
		user,
		{kind: 'thought', text: 'Checking fixtures'},
		{kind: 'agent', text: 'Reading the file'},
		tool,
		{kind: 'subagent', id: 'a', title: 'Explore', state: 'completed'},
		agent,
	];
	const html = render([...turn, user, tool, agent], true, false);
	t.is(html.match(/class="stream-work"/g)?.length, 1);
	t.regex(html, /class="stream-work"><details><summary[^>]*>Worked for 1m 2s/);
	t.regex(
		html,
		/Reading the file.*retry this file.*subagent-run-card.*<\/details><\/li><li class="gate-message-agent".*<strong>Answer<\/strong>/,
	);
	t.is(render([...turn, ...turn]).match(/class="stream-work"/g)?.length, 2);
	t.false(render([user, agent]).includes('stream-work'));
	t.false(render([user, tool]).includes('stream-work'));
	t.false(
		render([user, tool, agent, {kind: 'failure', text: 'failure'}]).includes(
			'stream-work',
		),
	);
	t.false(
		render([user, tool, {...agent, metadata: {outcome: 'cancelled'}}]).includes(
			'stream-work',
		),
	);
	t.false(render([user, tool, agent], true).includes('stream-work'));
	t.true(
		render([user, tool, {kind: 'agent', text: 'Answer'}]).includes(
			'Work details',
		),
	);
	t.true(
		render([
			user,
			tool,
			{kind: 'agent', text: 'Answer'},
			{kind: 'turn-metadata', metadata: {durationMs: 59}},
		]).includes('Worked for &lt;1s'),
	);
});

test('CHAT-05 cancelled and early turns keep their diagnostics visible', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: 'question'},
		{kind: 'tool', id: 'read', title: 'Read file', status: 'failed'},
		{kind: 'agent', text: 'limit reached'},
	];
	for (const stopReason of [
		'cancelled',
		'max_turn_requests',
		'max_tokens',
		'refusal',
	]) {
		const html = renderToStaticMarkup(
			createElement(ConversationStream, {
				transcript: {...emptyTranscript, items},
				running: false,
				stopReason,
			}),
		);
		t.false(html.includes('class="stream-work"'));
	}
});

test('CHAT-05 find reveals a tool title inside a group even when the title itself is unfolded', t => {
	const items: TranscriptItem[] = ['a', 'b'].map(id => ({
		kind: 'tool',
		id,
		title: id,
		toolKind: 'search',
		status: 'completed',
	}));
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {...emptyTranscript, items},
			running: false,
			find: {
				query: 'b',
				activeId: 'tool:b:0:tool-title:0:0',
				activeTarget: {
					rowKey: 'tool:b:0',
					itemIndex: 1,
					field: 'tool-title',
					fieldIndex: 0,
					folded: false,
				},
				revision: 1,
			},
		}),
	);
	t.regex(html, /class="stream-tool-group"><details open/);
	t.true(html.includes('data-find-id="tool:b:0:tool-title:0"'));
});

test('a live edit beside a completed read stays visible with its own status (C-17 C-18 C-19)', t => {
	const html = render(
		[
			{
				kind: 'tool',
				id: 'a',
				title: 'src/export.ts',
				status: 'completed',
				toolKind: 'read',
			},
			{
				kind: 'tool',
				id: 'b',
				title: 'src/export.ts',
				status: 'in_progress',
				toolKind: 'edit',
			},
		],
		true,
	);
	t.is(html.match(/class="gate-message-tool"/g)?.length, 2);
	t.false(html.includes('stream-tool-group'));
	t.true(html.includes('Editing '));
	t.true(html.includes('running'));
	t.false(html.includes('waiting for Nanocoder'));
	t.false(html.includes('tool <code'));
	t.false(html.includes(': completed'));
});

test('a running tool row shows its kind once and its reported title once (C-19)', t => {
	const html = render(
		[
			{
				kind: 'tool',
				id: 'c',
				title: 'execute_bash: pnpm test:unit -- export',
				status: 'in_progress',
				toolKind: 'execute',
			},
		],
		true,
	);
	t.true(html.includes('<span class="stream-tool-verb">Running </span>'));
	t.true(html.includes('stream-tool-prefix'));
	t.true(html.includes('lucide-square-terminal'));
	t.is(html.match(/data-find-id="[^"]+tool-title:0"/g)?.length, 1);
	t.false(html.includes('stream-tool-wait'));
});
test('a finished tool row shows its kind word once, dropping it when the title already has it', t => {
	const kept = render([
		{
			kind: 'tool',
			id: 'e',
			title: 'src/export.ts',
			status: 'completed',
			toolKind: 'read',
		},
	]);
	t.true(kept.includes('<span class="stream-tool-verb">Read </span>'));
	const once = render([
		{
			kind: 'tool',
			id: 'f',
			title: 'read src/export.ts',
			status: 'completed',
			toolKind: 'read',
		},
	]);
	t.false(once.includes('<span class="stream-tool-verb">Read </span>'));
	t.regex(
		once,
		/<code class="stream-tool-name" data-find-id="[^"]+">read src\/export\.ts<\/code>/,
	);
});

test('find marks each searchable field, and an active match in a closed disclosure opens it', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: 'api question', messageId: 'u1'},
		{
			kind: 'tool',
			id: 'call-1',
			title: 'read src/api.ts',
			status: 'completed',
			details: {
				locations: [{path: 'src/api.ts', line: 12}],
				content: ['api line'],
			},
		},
	];
	const closed = render(items);
	t.true(closed.includes('data-row-key="user:u1:0"'));
	t.true(closed.includes('data-find-id="user:u1:0:user:0"'));
	t.true(closed.includes('data-find-id="tool:call-1:0:tool-title:0"'));
	t.true(closed.includes('data-find-id="tool:call-1:0:tool-location:0"'));
	t.true(closed.includes('data-find-id="tool:call-1:0:tool-content:0"'));
	t.false(closed.includes('<details open'));
	const found = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {...emptyTranscript, items},
			running: false,
			find: {
				query: 'api',
				activeId: 'tool:call-1:0:tool-content:0:0',
				activeTarget: {
					rowKey: 'tool:call-1:0',
					itemIndex: 1,
					field: 'tool-content',
					fieldIndex: 0,
					folded: true,
				},
				revision: 1,
			},
		}),
	);
	t.true(found.includes('<details open=""'));
});

test('a delegated run title is findable through its progress line', t => {
	const html = render(
		[
			{
				kind: 'tool',
				id: 'd',
				title: 'delegate api work',
				status: 'in_progress',
				delegation: {history: false, task: 'api task'},
			},
		],
		true,
	);
	t.true(html.includes('data-find-id="tool:d:0:tool-title:0"'));
});

test('FILE-03 only main-annotated project locations and plan file URIs render as open buttons', t => {
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{
						kind: 'tool',
						id: 't1',
						title: 'read',
						status: 'completed',
						details: {
							locations: [
								{
									path: '/project/src/app.ts',
									line: 14,
									projectFile: {path: 'src/app.ts', line: 14},
								},
								{
									path: '/outside/secret.txt',
									line: 2,
								},
							],
						},
					},
					{
						kind: 'plan',
						content: {
							kind: 'file',
							uri: 'file:///project/docs/plan.md#L7',
							projectFile: {path: 'docs/plan.md', line: 7},
						},
					},
					{
						kind: 'plan',
						content: {
							kind: 'file',
							uri: 'https://example.com/plan.md',
						},
					},
				],
			},
			running: false,
			onOpenFile() {},
		}),
	);
	t.true(
		html.includes(
			'aria-label="open src/app.ts at line 14">src/app.ts:14</button>',
		),
	);
	t.true(
		html.includes(
			'aria-label="open docs/plan.md at line 7">docs/plan.md:7</button>',
		),
	);
	t.false(html.includes('open /outside/secret.txt'));
	t.true(html.includes('>/outside/secret.txt:2</p>'));
	t.true(
		html.includes(
			'plan file not opened: <code>https://example.com/plan.md</code>',
		),
	);
});

test('the connected stream shows the transcript it reads from its store (CHAT-03, PERF-04)', t => {
	const html = renderToStaticMarkup(
		createElement(ConnectedConversationStream, {
			running: false,
			subscribeTranscript: () => () => {},
			getTranscript: () => ({
				...emptyTranscript,
				items: [{kind: 'user', text: 'question from the store'}],
			}),
		}),
	);
	t.true(html.includes('question from the store'));
});

test('CHAT-05 failed reads show the error first and keep the exact input available to find and copy', t => {
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{
						kind: 'tool',
						id: 'call',
						toolKind: 'read',
						title: 'read_file: README.md',
						status: 'failed',
						details: {
							input: '{"start_cell":0}',
							output: 'Notebook fields are invalid.',
						},
					},
				],
			},
			running: false,
			onCopy: async () => true,
		}),
	);
	t.is(html.match(/class="stream-tool-verb"/g)?.length, 1);
	t.false(html.includes('Reading '));
	t.true(
		html.indexOf('Notebook fields are invalid.') < html.indexOf('start_cell'),
	);
	t.true(html.includes('aria-label="copy input"'));
	t.true(html.includes('aria-label="copy output"'));
	t.true(html.includes('data-find-id="tool:call:0:tool-input:0"'));
	t.true(html.includes('data-find-id="tool:call:0:tool-output:0"'));
});

test('CHAT-05 FILE-08 early stop offers a file preview only for a failed local read in this turn', t => {
	const prompt: TranscriptItem = {kind: 'user', text: 'read'};
	const read: TranscriptItem = {
		kind: 'tool',
		id: 'call',
		toolKind: 'read',
		title: 'read_file: README.md',
		status: 'failed',
		details: {
			locations: [{path: 'README.md', projectFile: {path: 'README.md'}}],
		},
	};
	const stopped = (items: TranscriptItem[], stopReason = 'max_turn_requests') =>
		renderToStaticMarkup(
			createElement(ConversationStream, {
				transcript: {...emptyTranscript, items},
				running: false,
				stopReason,
				onReviewFile() {},
			}),
		).includes('Review README.md in Files');
	t.true(stopped([prompt, read, {kind: 'agent', text: 'loop stopped'}]));
	t.false(stopped([prompt, read, prompt]));
	t.false(stopped([prompt, read, {...read, status: 'completed'}]));
	t.false(
		stopped([prompt, {...read, details: {locations: [{path: 'README.md'}]}}]),
	);
	t.false(stopped([prompt, read], 'cancelled'));
});

test('CHAT-07 unsettled tools in stopped turns never claim to be running', t => {
	const item: TranscriptItem = {
		kind: 'tool',
		id: 'x',
		title: 'execute_bash: check',
		status: 'in_progress',
		toolKind: 'execute',
	};
	for (const html of [
		render([item]),
		render([item, {kind: 'user', text: 'next'}], true),
	]) {
		t.false(html.includes('spinner'));
		t.false(html.includes('>running<'));
		t.true(html.includes('result not reported'));
	}
	const cancelled = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {...emptyTranscript, items: [item]},
			running: false,
			outcome: 'cancelled',
		}),
	);
	t.true(cancelled.includes('interrupted'));
	t.false(cancelled.includes('Ran '));
});

test('CHAT-08 a later timed reply never becomes the start of an older chat', t => {
	const lastActivityAt = new Date(2026, 9, 31, 11, 16).getTime();
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {
				...emptyTranscript,
				items: [
					{kind: 'user', text: 'older question'},
					{kind: 'agent', text: 'older reply'},
					{kind: 'user', text: 'recent question', at: lastActivityAt - 60000},
					{kind: 'agent', text: 'recent reply', at: lastActivityAt},
				],
			},
			lastActivityAt: new Date(lastActivityAt).toISOString(),
			running: false,
			now: () => lastActivityAt,
		}),
	);
	t.regex(html, /Last active · <time[^>]*>today · 11:16 AM<\/time>/);
});
