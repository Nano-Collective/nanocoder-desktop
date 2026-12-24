import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {toTurnEvent} from '@/main/nanocoder/turn-events';
import {ConversationStream} from '@/renderer/conversation-stream';
import {
	applyEvent,
	emptyTranscript,
	settleSubagentTurn,
} from '@/renderer/transcript';

function mapped(...args: Parameters<typeof toTurnEvent>) {
	const event = toTurnEvent(...args);
	if (!event) throw new Error('Fixture update did not map');
	return event;
}

const delegation = () =>
	mapped({
		sessionUpdate: 'tool_call',
		toolCallId: 'parent-call',
		title: 'explore: inspect fixture',
		kind: 'think',
		status: 'pending',
		rawInput: {
			subagent_type: 'explore',
			description: 'inspect fixture',
			prompt: 'private fixture prompt',
		},
	});

test('SUB-03 prefixed child completion means approval, not successful execution', t => {
	const event = mapped({
		sessionUpdate: 'tool_call',
		toolCallId: 'subagent:inner',
		title: 'execute_bash (explore)',
		kind: 'execute',
		status: 'completed',
	});
	t.is(event.type === 'tool' && event.approvalOnly, true);
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript: applyEvent(emptyTranscript, event),
			running: false,
		}),
	);
	t.true(html.includes('approved'));
	t.true(html.includes('execution result not reported'));
	t.false(html.includes('succeeded'));
});

test('SUB-07 replay and SDK child rows are fallback cards without live controls', t => {
	const historical = mapped(
		{
			sessionUpdate: 'tool_call',
			toolCallId: 'history',
			title: 'agent',
			status: 'completed',
		},
		{history: true},
	);
	const title = ['<script>', 'fixture', '</script>'].join('');
	const transcript = applyEvent(applyEvent(emptyTranscript, historical), {
		type: 'subagent',
		id: 'unlinked-child',
		title,
		state: null,
	});
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {
			transcript,
			running: true,
			onStopTurn: async () => {},
		}),
	);
	t.is((html.match(/class="subagent-run-card"/g) ?? []).length, 2);
	t.true(html.includes('aria-label="subagent run 1 of 2: subagent"'));
	t.true(html.includes('aria-label="subagent run 2 of 2: subagent"'));
	t.true(html.includes('historical outcome not reported'));
	t.true(html.includes('child tool details were not reported'));
	t.false(html.includes('<button'));
	t.notRegex(html, /<script\b/i);
});

test('SUB-04 known interrupted cards keep their outcome when another turn starts', t => {
	const settled = settleSubagentTurn(
		applyEvent(emptyTranscript, delegation()),
		'cancelled',
	);
	const state = applyEvent(
		applyEvent(settled, {type: 'user', text: 'next turn'}),
		delegation(),
	);
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {transcript: state, running: true}),
	);
	t.true(html.includes('interrupted'));
	t.true(html.includes('pending'));
	t.false(html.includes('result not reported'));
	t.is(state.items[0], settled.items[0]);
});

test('SUB-01 settled unfinished runs reject late progress without inventing success', t => {
	const settled = settleSubagentTurn(
		applyEvent(emptyTranscript, delegation()),
		'completed',
	);
	const next = applyEvent(settled, {
		type: 'tool',
		id: 'parent-call',
		status: 'in_progress',
		title: 'late progress',
	});
	t.is(next.items[0], settled.items[0]);
	const html = renderToStaticMarkup(
		createElement(ConversationStream, {transcript: next, running: false}),
	);
	t.true(html.includes('result not reported'));
	t.false(html.includes('✓'));
});
