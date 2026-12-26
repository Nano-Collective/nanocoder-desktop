import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ApprovalRequests} from '@/renderer/approval-requests';
import type {PermissionRequestInfo} from '@/shared/ipc';

const request: PermissionRequestInfo = {
	id: 'private-request',
	question: true,
	title: 'Which files?',
	options: ['Changed files', 'All files'].map((name, index) => ({
		name,
		id: `answer-${index}`,
		kind: 'allow_once',
	})),
};

function render(value: PermissionRequestInfo) {
	return renderToStaticMarkup(
		createElement(ApprovalRequests, {
			requests: [value],
			mode: 'normal',
			busy: true,
			onAnswer: async () => ({ok: true, value: null}),
		}),
	);
}

test('DEC-41 the banner groups only the offered choices, unselected and in order', t => {
	const html = render(request);
	t.regex(html, /class="question-dialog question-banner"/);
	t.true(html.includes('aria-label="close choice"'));
	t.regex(html, /role="group" aria-labelledby="[^"]+-question"/);
	t.deepEqual(
		[...html.matchAll(/<kbd>(\d)<\/kbd>/g)].map(item => item[1]),
		['1', '2'],
	);
	t.is(html.match(/aria-pressed="false"/g)?.length, 2);
	t.true(html.indexOf('Changed files') < html.indexOf('All files'));
	t.false(html.includes('private-request'));
	t.notRegex(html, /<input|<textarea/);
});

test('DEC-41 no banner shortcuts for ordinary approvals or schedule proposals', t => {
	t.false(
		render({...request, question: undefined}).includes('question-banner'),
	);
	const schedule = render({
		...request,
		schedule: {projectId: 'p', root: '/p', instructions: 'test'},
	});
	t.true(schedule.includes('schedule-question'));
	t.false(schedule.includes('question-banner'));
	t.false(schedule.includes('question-choice'));
});
