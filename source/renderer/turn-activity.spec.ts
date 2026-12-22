import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ConversationStream} from '@/renderer/conversation-stream';
import type {Transcript, TranscriptItem} from '@/renderer/transcript';

const prompt: TranscriptItem = {kind: 'user', text: 'check', at: 1000};
const command: TranscriptItem = {
	kind: 'tool',
	id: 'a',
	title: 'execute_bash: pnpm test',
	status: 'in_progress',
};
function activity(
	items: TranscriptItem[],
	extra: Partial<Transcript> = {},
	running = true,
	stopping = false,
) {
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: {items, permissions: [], ...extra},
			now: () => 66000,
			running,
			stopping,
		}),
	);
	return html.match(/<section class="turn-activity".*?<\/section>/s)?.[0] ?? '';
}

test('CHAT-05 shows only current turn activity, with no speculative thinking or previous commands', t => {
	const first = activity([command, prompt]);
	t.true(first.includes('working'));
	t.true(first.includes('1m 05s'));
	t.false(first.includes('thinking'));
	t.false(first.includes('pnpm'));
	t.is(activity([prompt, command], {}, false), '');
	t.true(
		activity([prompt, {kind: 'agent', text: 'reply'}]).includes('writing'),
	);
	const thought = activity([prompt, {kind: 'thought', text: 'reported text'}]);
	t.true(thought.includes('thinking'));
	t.false(thought.includes('reported text'));
});

test('CHAT-19 displays reported context only and separates it from plan progress', t => {
	const plan: TranscriptItem = {
		kind: 'plan',
		id: 'p',
		content: {
			kind: 'items',
			entries: [
				{content: 'verify', priority: 'high', status: 'in_progress'},
				{content: 'edit', priority: 'high', status: 'completed'},
			],
		},
	};
	const items = [prompt, plan];
	t.true(activity(items).includes('1/2 steps'));
	t.false(activity(items).includes('%'));
	t.true(
		activity(items, {context: {used: 20, size: 80}}).includes('25% context'),
	);
	t.false(activity(items, {context: {used: 20, size: 0}}).includes('%'));
});

test('CHAT-05 ACP-12 compaction starts and ends with the reported events', t => {
	const step: TranscriptItem = {
		kind: 'compaction',
		status: 'started',
		id: 'context',
	};
	t.true(activity([prompt, step]).includes('compacting context'));
	t.false(
		activity([prompt, {...step, status: 'done'}]).includes(
			'compacting context',
		),
	);
});
