import test from 'ava';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
	createMarkdownQuoteMatcher,
	projectMarkdownText,
} from '@/main/composer/markdown-text';
import {applyEvents, emptyTranscript} from '@/renderer/transcript';
import {assistantCiteKey, collectAssistantMessages} from '@/shared/composer';
import type {TurnEvent} from '@/shared/ipc';

const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim();

// Extracts visible text from react-markdown + remark-gfm HTML output, matching
// AgentMarkdown's image placeholder rendering.
function renderedMarkdownText(markdown: string): string {
	const html = renderToStaticMarkup(
		React.createElement(
			Markdown,
			{
				remarkPlugins: [remarkGfm],
				components: {
					img: ({alt}) =>
						React.createElement(
							'span',
							null,
							`[image not loaded: ${alt || 'image'}]`,
						),
				},
			},
			markdown,
		),
	);
	return html
		.replace(
			/<\/?(?:p|div|li|tr|td|th|h[1-6]|pre|blockquote|br)\b[^>]*>/giu,
			' ',
		)
		.replace(/<[^>]+>/gu, '')
		.replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) =>
			String.fromCodePoint(Number.parseInt(hex, 16)),
		)
		.replace(/&#([0-9]+);/gu, (_, dec: string) =>
			String.fromCodePoint(Number.parseInt(dec, 10)),
		)
		.replace(/&lt;/gu, '<')
		.replace(/&gt;/gu, '>')
		.replace(/&quot;/gu, '"')
		.replace(/&apos;/gu, "'")
		.replace(/&amp;/gu, '&');
}

test('citation matching matches react-markdown visible text for entities, links, code and tables (#73)', async t => {
	const cases: Array<{markdown: string; quotes: string[]}> = [
		{
			markdown: 'The value is &lt;10.',
			quotes: ['The value is <10.'],
		},
		{
			markdown:
				'Use `a &lt; b` and &amp; &quot;hi&quot; &#60; &#x3E; &mdash; &apos;ok&apos;',
			quotes: ['a &lt; b', '& "hi" < > — \'ok\''],
		},
		{
			markdown:
				'See [docs][1], [guide] and <https://example.com>.\n\n[1]: https://example.com\n[guide]: https://example.com/guide',
			quotes: ['See docs, guide and https://example.com.'],
		},
		{
			markdown:
				'Check **foo_bar_baz** with _italic_ and ~~old~~ and ``a ` b`` and \\*literal\\*.',
			quotes: [
				'Check foo_bar_baz with italic and old and a ` b and *literal*.',
			],
		},
		{
			markdown: 'Diagram: ![architecture](https://example.com/a.png)',
			quotes: ['Diagram: [image not loaded: architecture]', 'architecture'],
		},
		{
			markdown: '| Col A | Col B |\n| --- | --- |\n| &lt;1 | `x\\|y` |',
			quotes: ['Col A Col B <1 x|y'],
		},
		{
			markdown: '```ts\nconst x = "&lt;kept&gt;";\n```\nAfter &gt; 0.',
			quotes: ['const x = "&lt;kept&gt;";', 'After > 0.'],
		},
	];

	for (const item of cases) {
		const projected = normalize(projectMarkdownText(item.markdown));
		const rendered = normalize(renderedMarkdownText(item.markdown));
		const matcher = createMarkdownQuoteMatcher(item.markdown);
		for (const quote of item.quotes) {
			t.true(
				rendered.includes(normalize(quote)),
				`expected react-markdown to render "${quote}" in "${rendered}"`,
			);
			t.true(
				projected.includes(normalize(quote)),
				`expected projectMarkdownText to contain "${quote}" in "${projected}"`,
			);
			t.true(
				await matcher.matchesAsync(normalize(quote)),
				`expected async citation matching to contain "${quote}"`,
			);
		}
	}
	const hiddenDestination = createMarkdownQuoteMatcher(
		'[Visible label](https://example.com/hidden-destination)',
	);
	t.false(await hiddenDestination.matchesAsync('hidden-destination'));
});

test('long plain-text citation matching crosses the async matcher boundary (#73)', async t => {
	const passage =
		'Plain assistant prose keeps its exact visible words and spacing. ';
	const markdown = `${passage.repeat(12_000)}Unique citation near the end.`;
	const matcher = createMarkdownQuoteMatcher(markdown);
	const pending = matcher.matchesAsync('Unique citation near the end.');
	let settled = false;
	void pending.then(() => {
		settled = true;
	});
	t.false(settled, 'matching should cross an async boundary');
	t.true(await pending);
	t.false(await matcher.matchesAsync('not visible in this assistant reply'));
	// The worker and local test matcher project the same visible Markdown text.
	t.true(await matcher.matchesAsync('Unique citation near the end.'));
});

test('async citation matching accepts visible table and setext text but rejects Markdown punctuation (#73)', async t => {
	const matcher = createMarkdownQuoteMatcher(
		'**Visible bold** text.\n\nSection heading\n===============\n\n| left cell | right cell |\n| --- | --- |\n| alpha | beta |',
	);
	t.true(await matcher.matchesAsync('Visible bold text.'));
	t.true(await matcher.matchesAsync('Section heading'));
	t.true(await matcher.matchesAsync('left cell right cell alpha beta'));
	t.false(await matcher.matchesAsync('**'));
	t.false(await matcher.matchesAsync('==============='));
});

test('quote matching does not expose Markdown-only thematic breaks (#73)', async t => {
	const matcher = createMarkdownQuoteMatcher(
		'Heading text\n---\nVisible paragraph after the rule.',
	);
	t.true(await matcher.matchesAsync('Heading text'));
	t.true(await matcher.matchesAsync('Visible paragraph after the rule.'));
	t.false(await matcher.matchesAsync('---'));
	t.false(
		await createMarkdownQuoteMatcher('#\nVisible heading').matchesAsync('#'),
	);
});

test('a numbered line continuing a long paragraph keeps its visible marker (#73)', async t => {
	const markdown = `${'Long assistant prose. '.repeat(220)}\n2. Continue the same paragraph.`;
	const matcher = createMarkdownQuoteMatcher(markdown);
	t.true(await matcher.matchesAsync('2. Continue the same paragraph.'));
});

test('collectAssistantMessages matches transcript assistant row grouping across cleared plans and metadata (#73)', t => {
	const events: TurnEvent[] = [
		{type: 'user', text: 'first question'},
		{type: 'text', messageId: 'm1', text: 'First'},
		{
			type: 'plan',
			id: 'plan-1',
			content: {
				kind: 'items',
				entries: [
					{content: 'step one', priority: 'medium', status: 'in_progress'},
				],
			},
		},
		{type: 'plan', id: 'plan-1', content: null},
		{type: 'text', messageId: 'm1', text: ' second'},
		{type: 'metadata', metadata: {usage: {inputTokens: 10, outputTokens: 5}}},
		{type: 'tool', id: 'tool-1', title: 'read file', status: 'completed'},
		{type: 'text', messageId: 'm2', text: 'After tool'},
		{type: 'user', text: 'second question'},
		{type: 'metadata', metadata: {usage: {inputTokens: 4, outputTokens: 2}}},
		{type: 'text', messageId: 'm3', text: 'Third row'},
	];

	const transcript = applyEvents(emptyTranscript, events);
	const expected = new Map<string, string>();
	let ordinal = 0;
	for (const item of transcript.items) {
		if (item.kind === 'agent')
			expected.set(assistantCiteKey(ordinal++), item.text);
	}

	const actual = collectAssistantMessages(events);
	t.deepEqual(actual, expected);
	t.is(actual.get('assistant:0'), 'First second');
	t.is(actual.get('assistant:1'), 'After tool');
	t.is(actual.get('assistant:2'), 'Third row');
});
