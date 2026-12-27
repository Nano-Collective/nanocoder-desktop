import test from 'ava';
import {
	citationDraft,
	citationText,
	editCitationDraft,
	insertCitation,
	updateCitations,
} from '@/renderer/citations';

const quote = {
	text: 'North handled 42 of 60 visits.',
	comment: 'Use both pier counts.',
	source: {scope: 'root', row: 'reply', offset: 10, length: 30},
};

test('CHAT-16 cites inline at the caret and retains the complete source for send and stash', t => {
	const text = insertCitation('Before after', 6, quote);
	t.is(
		text,
		'Before “North handled 42 of 60 visits.”: Use both pier counts. after',
	);
	const draft = citationDraft(text, [quote]);
	t.is(draft.value, 'Before ❝ Use both pier counts. ✎ after');
	t.is(editCitationDraft(draft, `!${draft.value}`), `!${text}`);
	t.is(editCitationDraft(draft, `${draft.value}!`), `${text}!`);
	t.is(editCitationDraft(draft, 'Before  after'), 'Before  after');
	t.is(citationDraft(text, []).value, text);
});

test('CHAT-16 duplicate labels keep their own quote and partial deletions never leave a hidden source', t => {
	const second = {...quote, text: 'South handled 18.'};
	const text = `${citationText(quote)} and ${citationText(second)}`;
	const draft = citationDraft(text, [quote, second]);
	t.is(draft.spans.length, 2);
	t.is(
		editCitationDraft(draft, draft.value.slice(0, -1)),
		`${citationText(quote)} and `,
	);
	t.is(
		editCitationDraft(draft, draft.value.slice(draft.spans[1].start), 0),
		citationText(second),
	);
	t.is(editCitationDraft(draft, ''), '');
});

test('CHAT-16 identical citations keep their original rows across insert, edit and removal', t => {
	const other = {...quote, source: {...quote.source, row: 'earlier'}};
	const text = citationText(quote);
	const entry = citationDraft(text, [quote]);
	const saved = updateCitations(entry, 0, 0, other);
	const view = citationDraft(`${text} ${text}`, saved);
	t.deepEqual(
		view.spans.map(item => item.citation.source.row),
		['earlier', 'reply'],
	);
	const first = view.spans[0];
	const remaining = updateCitations(view, first.start, first.end);
	t.is(citationDraft(text, remaining).spans[0].citation, quote);
	const edited = {...other, comment: 'Compare'};
	t.deepEqual(updateCitations(view, first.start, first.end, edited), [
		edited,
		quote,
	]);
	t.deepEqual(citationDraft(text, saved), {value: text, spans: []});
});

test('CHAT-16 long multiline labels stay compact without splitting a Unicode character', t => {
	const citation = {
		...quote,
		comment: `${'a'.repeat(35)}🌊\n${'b'.repeat(80)}`,
	};
	const sent = citationText(citation);
	const draft = citationDraft(sent, [citation]);
	t.is(draft.value, `❝ ${'a'.repeat(35)}🌊… ✎`);
	t.is(
		editCitationDraft(draft, `${draft.value} Please check`),
		`${sent} Please check`,
	);
});
