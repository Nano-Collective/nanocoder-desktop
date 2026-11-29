import test from 'ava';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {projectMarkdownText} from '@/main/composer/markdown-text';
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

test('projectMarkdownText matches react-markdown visible text for entities, links, code and tables (#73)', t => {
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
		for (const quote of item.quotes) {
			t.true(
				rendered.includes(normalize(quote)),
				`expected react-markdown to render "${quote}" in "${rendered}"`,
			);
			t.true(
				projected.includes(normalize(quote)),
				`expected projectMarkdownText to contain "${quote}" in "${projected}"`,
			);
		}
	}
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
