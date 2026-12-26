import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	ApprovalRequests,
	isOutsideShelf,
	openQuestionId,
	reportedToolName,
	shortcutOption,
} from '@/renderer/approval-requests';
import type {PermissionRequestInfo} from '@/shared/ipc';

const request: PermissionRequestInfo = {
	id: 'fixture-request',
	title: 'fixture command',
	options: [
		{id: 'a', name: 'Allow once', kind: 'allow_once'},
		{id: 'b', name: 'Allow always', kind: 'allow_always'},
		{id: 'c', name: 'Reject once', kind: 'reject_once'},
		{id: 'd', name: 'Reject all', kind: 'reject_always'},
	],
};

const question: PermissionRequestInfo = {
	id: 'fixture-question',
	title: 'which rows should the export include?',
	question: true,
	options: [
		{id: 'answer-0', name: 'current filtered rows', kind: 'allow_once'},
		{id: 'answer-1', name: 'all rows', kind: 'allow_once'},
	],
};

test('a collapsed question stays pending in the shelf and is never answered by collapsing', t => {
	t.is(openQuestionId([question], new Set()), question.id);
	t.is(openQuestionId([question], new Set([question.id])), undefined);
	t.is(openQuestionId([request, question], new Set()), undefined);
	t.is(
		openQuestionId([{...question, question: undefined}], new Set()),
		undefined,
	);
	const markup = renderToStaticMarkup(
		createElement(ApprovalRequests, {
			requests: [request, question],
			mode: 'normal',
			busy: true,
			onAnswer: async () => ({ok: true, value: null}),
		}),
	);
	t.false(markup.includes('<dialog'));
	t.is((markup.match(/role="alertdialog"/g) ?? []).length, 1);
	t.true(markup.includes('1 more request'));
	t.true(markup.includes(question.title));
});

test('DEC-58 a schedule never becomes a generic allow option when its folder is unavailable', t => {
	const proposal = {
		...request,
		schedule: {
			projectId: 'other',
			root: '/other',
			instructions: 'Review changes.',
		},
	};
	t.is(openQuestionId([proposal], new Set([proposal.id])), proposal.id);
	const markup = renderToStaticMarkup(
		createElement(ApprovalRequests, {
			requests: [proposal],
			mode: 'normal',
			busy: true,
			onAnswer: async () => ({ok: true, value: null}),
		}),
	);
	t.true(markup.includes('Decline'));
	t.false(markup.includes('Allow once'));
	t.false(markup.includes('Review plan'));
	t.false(markup.includes('Review changes.'));
});

test('digit shortcuts select only offered options and never modified, repeated or Escape keys', t => {
	const key = (value: string, extra: Partial<KeyboardEvent> = {}) => ({
		key: value,
		repeat: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		...extra,
	});
	t.is(shortcutOption(key('1'), question.options)?.id, 'answer-0');
	t.is(shortcutOption(key('2'), question.options)?.id, 'answer-1');
	for (const value of ['0', '3', '9', '12', '', 'Escape', 'Enter', 'a'])
		t.is(shortcutOption(key(value), question.options), undefined);
	for (const extra of [
		{repeat: true},
		{altKey: true},
		{ctrlKey: true},
		{metaKey: true},
		{shiftKey: true},
	])
		t.is(shortcutOption(key('1', extra), question.options), undefined);
	t.is(shortcutOption(key('1'), []), undefined);
});

test('D-05 tool name is the leading identifier, empty names and over-long names are left out', t => {
	t.is(reportedToolName('execute_bash: echo a: b: c'), 'execute_bash');
	t.is(reportedToolName(': echo a'), undefined);
	t.is(reportedToolName(`${'a'.repeat(64)}: x`), 'a'.repeat(64));
	t.is(reportedToolName(`${'a'.repeat(65)}: x`), undefined);
});

test('a subagent question names its source inside the dialog it is described by', t => {
	const markup = renderToStaticMarkup(
		createElement(ApprovalRequests, {
			requests: [
				{
					...question,
					source: {
						kind: 'subagent',
						toolCallId: 'subagent:fixture',
						label: 'execute_bash (explore)',
					},
				},
			],
			mode: 'normal',
			busy: true,
			onAnswer: async () => ({ok: true, value: null}),
		}),
	);
	const dialog = /<dialog [^>]*>/.exec(markup)?.[0] ?? '';
	const describedBy = /aria-describedby="([^"]+)"/.exec(dialog)?.[1] ?? '';
	const sourceId = /<p id="([^"]+-source)"/.exec(markup)?.[1];
	t.regex(dialog, /role="alertdialog"/);
	t.true(markup.includes('subagent approval'));
	t.true(markup.includes('parent run not reported'));
	t.true(markup.includes(question.title));
	t.true(sourceId !== undefined && describedBy.split(' ').includes(sourceId));
	t.is((markup.match(/class="question-choice"/g) ?? []).length, 2);
});

test('focus outside the shelf is an origin, but focus inside it never is (ask_user focus return)', t => {
	class FakeHTMLElement {
		shelf = false;
		closest(selector: string) {
			return this.shelf && selector === '.approval-requests' ? this : null;
		}
	}
	const globals = globalThis as {HTMLElement?: unknown};
	const real = globals.HTMLElement;
	globals.HTMLElement = FakeHTMLElement;
	try {
		const body = new FakeHTMLElement() as unknown as Element;
		const outside = new FakeHTMLElement() as unknown as Element;
		const inside = Object.assign(new FakeHTMLElement(), {
			shelf: true,
		}) as unknown as Element;
		const svg = {closest: () => null} as unknown as Element;
		t.true(isOutsideShelf(outside, body));
		t.false(isOutsideShelf(inside, body));
		t.false(isOutsideShelf(body, body));
		t.false(isOutsideShelf(null, body));
		t.false(isOutsideShelf(svg, body));
	} finally {
		globals.HTMLElement = real;
	}
});
