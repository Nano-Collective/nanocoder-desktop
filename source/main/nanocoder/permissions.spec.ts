import type {
	CreateElicitationRequest,
	RequestPermissionRequest,
} from '@agentclientprotocol/sdk';
import test from 'ava';
import {PermissionBroker} from '@/main/nanocoder/permissions';
import type {TurnEvent} from '@/shared/ipc';

const request: RequestPermissionRequest = {
	sessionId: 's1',
	toolCall: {toolCallId: 'call_1', title: 'execute_bash: ls'},
	options: [
		{optionId: 'allow', name: 'Allow', kind: 'allow_once'},
		{optionId: 'deny', name: 'Deny', kind: 'reject_once'},
	],
};

function broker() {
	const events: TurnEvent[] = [];
	return {events, broker: new PermissionBroker(event => events.push(event))};
}

const properties = {
	q1: {
		type: 'string',
		title: 'Arrivals',
		description: 'Which rows?',
		enum: ['Current', 'All'],
	},
	q1_other: {type: 'string', title: 'Other: Arrivals', maxLength: 2000},
	q2: {
		type: 'string',
		title: 'Format',
		description: 'Which format?',
		enum: ['CSV', 'JSON'],
	},
};
const form: CreateElicitationRequest = {
	sessionId: 's1',
	toolCallId: 'call_2',
	mode: 'form',
	message: 'Choose export settings',
	requestedSchema: {type: 'object', properties, required: ['q2']},
};

test('CHAT-21 withdrawing one request leaves its sibling active and emits no receipt', async t => {
	const {events, broker: b} = broker();
	const formAbort = new AbortController();
	const toolAbort = new AbortController();
	const response = b.elicit(form, formAbort.signal);
	const ordinary = b.request(request, false, toolAbort.signal);
	formAbort.abort();
	t.false(b.answer('permission-1', [{choice: 0}, {choice: 1}]));
	t.deepEqual(await response, {action: 'cancel'});
	t.true(b.answer('permission-2', 'deny'));
	t.deepEqual(await ordinary, {
		outcome: {outcome: 'selected', optionId: 'deny'},
	});
	toolAbort.abort();
	t.deepEqual(await b.elicit(form, formAbort.signal), {action: 'cancel'});
	t.deepEqual(events.slice(2), [
		{type: 'permission-closed', id: 'permission-1'},
		{type: 'permission-closed', id: 'permission-2'},
	]);
});

test('CHAT-21 a complete reviewed form is answered once, separately from permission choices', async t => {
	const {events, broker: b} = broker();
	const result = b.elicit(form);
	const first = events[0];
	if (first?.type !== 'permission') return t.fail();
	const {id, questions} = first.request;
	t.deepEqual(questions, [
		{
			title: 'Arrivals',
			prompt: 'Which rows?',
			options: ['Current', 'All'],
			freeform: true,
		},
		{
			title: 'Format',
			prompt: 'Which format?',
			options: ['CSV', 'JSON'],
			freeform: false,
		},
	]);
	t.false(b.answer(id, 'allow'));
	t.false(b.answer(id, [{choice: 0}]));
	t.false(b.answer(id, [{text: '   '}, {choice: 0}]));
	t.false(b.answer(id, [{text: 'x'.repeat(2001)}, {choice: 1}]));
	t.false(b.answer(id, [{choice: 2}, {choice: 0}]));
	t.false(b.answer(id, [{choice: 0}, {text: 'CSV'}]));
	t.is(events.length, 1);
	t.true(b.answer(id, [{text: '  Only last Friday.  '}, {choice: 0}]));
	t.deepEqual(await result, {
		action: 'accept',
		content: {q1_other: 'Only last Friday.', q2: 'CSV'},
	});
	t.false(b.answer(id, [{choice: 0}, {choice: 0}]));
	t.deepEqual(events[1], {type: 'permission-closed', id});
	t.deepEqual(events[2], {
		type: 'question-receipt',
		id,
		answers: [
			{title: 'Arrivals', text: 'Only last Friday.'},
			{title: 'Format', text: 'CSV'},
		],
	});
	const ordinary = b.request(request);
	t.false(b.answer('permission-2', [{choice: 0}]));
	b.cancelAll();
	t.deepEqual(await ordinary, {outcome: {outcome: 'cancelled'}});
});

test('CHAT-21 unsupported forms never reach the renderer and cancellation sends no choices', async t => {
	const {events, broker: b} = broker();
	for (const fields of [
		{},
		{q2: properties.q2},
		{...properties, password: {type: 'string'}},
		{...properties, q1: {...properties.q1, enum: ['A', 'A']}},
		{...properties, q1: {...properties.q1, enum: ['A']}},
		{...properties, q1_other: {type: 'boolean'}},
	]) {
		t.deepEqual(
			await b.elicit({
				...form,
				requestedSchema: {type: 'object', properties: fields, required: ['q2']},
			}),
			{action: 'cancel'},
		);
	}
	t.is(events.length, 0);
	const response = b.elicit(form);
	b.cancelAll();
	t.deepEqual(await response, {action: 'cancel'});
	t.false(b.answer('permission-1', [{choice: 1}, {choice: 0}]));
	t.deepEqual(events.at(-1), {type: 'permission-closed', id: 'permission-1'});
});

test('ACP-10 long option identifiers round trip through a bounded request-local choice', async t => {
	const {events, broker: b} = broker();
	const long = 'x'.repeat(201);
	const response = b.request({
		...request,
		options: [
			{...request.options[0], optionId: long},
			{...request.options[1], optionId: 'option-0'},
		],
	});
	const first = events[0];
	if (first.type !== 'permission') return t.fail();
	const {id, options} = first.request;
	t.true(
		options.every(option => option.id.length > 0 && option.id.length <= 200),
	);
	t.not(options[0].id, options[1].id);
	t.false(b.answer(id, long));
	t.false(b.answer(id, 'unoffered'));
	t.true(b.answer(id, options[0].id));
	t.deepEqual(await response, {outcome: {outcome: 'selected', optionId: long}});
	t.false(b.answer(id, options[1].id));
});

test('SEC-09 a question answers only with its offered ids, matched exactly', async t => {
	const {events, broker: b} = broker();
	const response = b.request(
		{
			...request,
			toolCall: {toolCallId: 'call_1', title: 'which rows?', status: 'pending'},
			options: [
				{
					optionId: 'answer-0',
					name: 'current filtered rows',
					kind: 'allow_once',
				},
				{optionId: 'answer-1', name: 'all rows', kind: 'allow_once'},
			],
		},
		true,
	);
	t.is(events.length, 1);
	for (const id of [
		'answer-01',
		'answer-+0',
		'Answer-0',
		'answer-0 ',
		'answer-2',
		'allow',
		'',
	])
		t.false(b.answer('permission-1', id), JSON.stringify(id));
	t.true(b.answer('permission-1', 'answer-0'));
	t.deepEqual(await response, {
		outcome: {outcome: 'selected', optionId: 'answer-0'},
	});
	t.false(
		b.answer('permission-1', 'answer-0'),
		'a closed request stays closed',
	);
});

test('SEC-09 refuses an option Nanocoder did not offer', async t => {
	const {broker: b} = broker();
	const response = b.request(request);

	t.false(b.answer('permission-1', 'allow_always'));
	t.false(b.answer('permission-1', ''));
	t.true(b.answer('permission-1', 'deny'));
	t.deepEqual(await response, {
		outcome: {outcome: 'selected', optionId: 'deny'},
	});
});

test('SEC-09 refuses an unknown request and a second answer', async t => {
	const {broker: b} = broker();
	const response = b.request(request);

	t.false(b.answer('permission-9', 'allow'));
	t.true(b.answer('permission-1', 'allow'));
	t.false(b.answer('permission-1', 'deny'));
	t.deepEqual(await response, {
		outcome: {outcome: 'selected', optionId: 'allow'},
	});
});

test('SEC-09 answers every waiting request as cancelled on close', async t => {
	const {events, broker: b} = broker();
	const first = b.request(request);
	const second = b.request(request);
	b.cancelAll();

	t.deepEqual(await first, {outcome: {outcome: 'cancelled'}});
	t.deepEqual(await second, {outcome: {outcome: 'cancelled'}});
	t.deepEqual(
		events.filter(event => event.type === 'permission-closed'),
		[
			{type: 'permission-closed', id: 'permission-1'},
			{type: 'permission-closed', id: 'permission-2'},
		],
	);
	t.false(b.answer('permission-1', 'allow'));
});

test('BRW-14 a withdrawn request closes its card and answers cancelled, and cannot be answered after', async t => {
	const {events, broker: b} = broker();
	const controller = new AbortController();
	const response = b.request(request, false, controller.signal);
	controller.abort();
	t.deepEqual(await response, {outcome: {outcome: 'cancelled'}});
	t.deepEqual(events.at(-1), {type: 'permission-closed', id: 'permission-1'});
	t.false(b.answer('permission-1', 'allow'));
	const late = b.request(request, false, AbortSignal.abort());
	t.deepEqual(await late, {outcome: {outcome: 'cancelled'}});
});
