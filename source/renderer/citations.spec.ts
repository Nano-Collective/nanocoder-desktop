import test from 'ava';
import {
	citationDraft,
	citationText,
	editCitationDraft,
	insertCitation,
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
