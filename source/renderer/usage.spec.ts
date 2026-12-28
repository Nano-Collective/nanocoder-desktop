import test from 'ava';
import {applyEvent, emptyTranscript} from '@/renderer/transcript';
import {
	activity,
	breakdown,
	profileDay,
	threadReports,
	tokenCount,
} from '@/renderer/usage';
import {localDay, type UsageRow} from '@/shared/usage';

test('CHAT-19 token counts switch units only at thousands, millions and billions', t => {
	for (const [tokens, expected] of [
		[null, '—'],
		[0, '0'],
		[999, '999'],
		[1_000, '1K'],
		[10_800, '10.8K'],
		[549_874, '549.87K'],
		[999_999, '999.99K'],
		[1_000_000, '1M'],
		[1_154_355, '1.15M'],
		[999_999_999, '999.99M'],
		[1_000_000_000, '1B'],
		[2_500_000_000, '2.5B'],
	] as const)
		t.is(tokenCount(tokens), expected);
});

test('CHAT-19 a split-only report remains readable without inventing a total', t => {
	const transcript = applyEvent(
		applyEvent(emptyTranscript, {type: 'user', text: 'one'}),
		{
			type: 'metadata',
			metadata: {usage: {inputTokens: 200, outputTokens: 12}},
		},
	);
	const {latest} = threadReports(transcript);
	t.like(latest, {tokens: null, usage: {inputTokens: 200, outputTokens: 12}});
});

const today = new Date(2026, 2, 10, 12).getTime();
const row = (patch: Partial<UsageRow> = {}): UsageRow => ({
	at: today,
	threadId: 'one',
	title: 'Review',
	provider: 'Ollama',
	model: 'shared',
	tokens: 30,
	estimate: null,
	...patch,
});

test('profile activity counts distinct chats and reported tokens by local end hour', t => {
	const history = {
		enabled: true,
		since: null,
		truncated: true,
		rows: [
			row({at: localDay(today, 1)}),
			row({at: localDay(today, 1) - 1, tokens: null}),
			row({threadId: 'two', tokens: 17}),
			row({tokens: null}),
			row(),
			row({at: localDay(today)}),
			row({at: localDay(today) - 1}),
		],
	};
	const day = profileDay(history, today);
	t.like(day, {turns: 5, threads: 2, reports: 3, tokens: 77, limited: false});
	t.is(day.hours.length, 24);
	t.like(day.hours[0], {turns: 1, tokens: 30});
	t.like(day.hours[1], {turns: 0, tokens: 0});
	t.like(day.hours[12], {turns: 3, reports: 2, tokens: 47});
	t.like(day.hours[23], {turns: 1, reports: 0, tokens: null});
	t.true(profileDay(history, localDay(today, -1)).limited);
	t.like(profileDay(history, localDay(today, -2)), {turns: 0, limited: true});
});

test('calendar ranges include the first midnight, never tomorrow; gaps are distinct from idle days', t => {
	const rows = [
		row({at: localDay(today, -6)}),
		row({at: localDay(today, -6) - 1}),
		row({at: localDay(today, 1)}),
		row({at: localDay(today, -1), tokens: null}),
		row({provider: 'Router', tokens: 10, estimate: 0.002, threadId: 'two'}),
	];
	const view = activity(rows, today, 7);
	t.is(view.days.length, 7);
	t.like(view, {
		turns: 3,
		threads: 2,
		reports: 2,
		tokens: 40,
		priced: 1,
		estimate: 0.002,
		active: 3,
		peak: 30,
	});
	t.like(view.days[1], {turns: 0, tokens: 0});
	t.like(view.days[5], {turns: 1, tokens: null, estimate: null});
	t.is(activity(rows, today, 30).turns, 4);
	t.like(
		activity(
			rows.filter(r => r.provider === 'Ollama'),
			today,
			7,
		),
		{tokens: 30, estimate: null},
	);
});

test('breakdowns keep identically named models, titles and unattributed selections distinct', t => {
	const rows = [
		row(),
		row({provider: 'Router', threadId: 'two'}),
		row({provider: null, model: null, tokens: null}),
	];
	for (const dimension of ['Provider', 'Model', 'Thread'] as const) {
		const groups = breakdown(rows, dimension);
		t.is(groups.length, dimension === 'Thread' ? 2 : 3);
		t.is(
			groups.reduce((sum, group) => sum + group.rows.length, 0),
			3,
		);
	}
});

test('loaded reports respect prompt boundaries, do not sum repeated metadata or count ambiguous zero', t => {
	let transcript = emptyTranscript;
	for (const event of [
		{type: 'user', text: 'one', selection: {provider: 'A', model: 'm'}},
		{
			type: 'metadata',
			metadata: {usage: {inputTokens: 10, outputTokens: 10, totalTokens: 20}},
		},
		{type: 'metadata', metadata: {usage: {totalTokens: 20, cost: 0.01}}},
		{type: 'user', text: 'two'},
		{
			type: 'metadata',
			metadata: {
				usage: {inputTokens: 0, outputTokens: 0, totalTokens: 0, cost: 0},
			},
		},
	] as const)
		transcript = applyEvent(transcript, event);
	const view = threadReports(transcript);
	t.is(view.turns.length, 2);
	t.is(view.reports, 1);
	t.like(view.latest, {
		index: 1,
		tokens: 20,
		estimate: 0.01,
		provider: 'A',
		model: 'm',
	});
	t.like(view.turns[1], {
		tokens: null,
		estimate: null,
		provider: null,
		model: null,
	});
});
