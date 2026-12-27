import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentMarkdown, LocalUrlContext} from '@/renderer/agent-markdown';
import {CopyContext} from '@/renderer/copy-button';

const render = (text: string, streaming = false) =>
	renderToStaticMarkup(
		createElement(
			CopyContext.Provider,
			{value: async () => true},
			createElement(AgentMarkdown, {text, streaming}),
		),
	);

test('CHAT-05 HTML-only replies show their contents as they stream and settle', t => {
	const start = '<section><h2>North pier</h2>';
	t.regex(render(start, true), /<h2>North pier<\/h2>/);
	const html = render(`${start}<p>42 visits &amp; counting</p></section>`);
	t.true(html.includes('<h2>North pier</h2>'));
	t.true(html.includes('<p>42 visits &amp; counting</p>'));
	t.is(html.match(/North pier/g)?.length, 1);
});

test('CHAT-05 inline HTML respects Markdown siblings, source fences and inline code', t => {
	const html = render(
		'**Report:** <strong>North <em>pier</em></strong><br>42 visits\n\n`<i>literal</i>`\n\n```html\n<h2>Example</h2>\n```',
	);
	t.true(html.includes('<strong>North <em>pier</em></strong>'));
	t.regex(html, /<br\s*\/?>42 visits/);
	t.true(html.includes('&lt;i&gt;literal&lt;/i&gt;'));
	t.true(html.includes('Preview'));
	t.true(html.includes('aria-label="copy code"'));
	t.false(html.includes('<h2>Example</h2>'));
	t.false(render('```ts\nconst html = "<div>";\n```').includes('Preview'));
});

test('SEC-15 HTML is projected as text and structure, never attributes, resources or active content', t => {
	const html = render(
		'<!doctype html><html><head><title>Hidden title</title><style>body {color:red}</style></head>\n\n<body><h2 id="project" onclick="run()">North</h2><script>hiddenScript()</script><iframe src="https://fixture.invalid"></iframe><img src="file:///fixture"><form><input autofocus></form><p><a href="http://localhost:8000" class="stream-local-link">South</a> &lt;b&gt;</p></body></html>',
	);
	t.true(html.includes('<h2>North</h2>'));
	t.true(html.includes('South'));
	t.true(html.includes('&lt;b&gt;'));
	t.notRegex(html, /<(?:script|style|iframe|img|form|input|a)\b/i);
	t.notRegex(
		html,
		/onclick|hiddenScript|Hidden title|fixture|localhost|stream-local-link|color:red/,
	);
});

test('SEC-04 SEC-15 a non-visual or excessively deep HTML answer never disappears', t => {
	t.true(
		render('<script>hiddenScript()</script>').includes('No displayable HTML'),
	);
	const html = render(`${'<div>'.repeat(120)}Nested${'</div>'.repeat(120)}`);
	t.true(html.includes('Nested'));
	t.true(html.includes('&lt;div&gt;'));
});

test('CHAT-05 mixed HTML preserves paragraphs, footnotes and trailing Markdown', t => {
	const html = render(
		'<section>\n\n## Title\n\n<p>One <abbr>km</abbr><img src="missing"> away</p>\n\n</section>\n\nRead [^1]\n\n[^1]: Note.',
	);
	t.notRegex(html, /No displayable HTML|<img/);
	t.true(html.includes('<p>One km away</p>'));
	t.true(html.includes('Note.'));
	const doc = render('<html><body>Hello</body></html>\n\n**Next**');
	t.true(doc.includes('<strong>Next</strong>'));
	t.true(doc.includes('Preview'));
});

test('CHAT-05 HTML tables tolerate blank lines and implicit row groups', t => {
	const html = render(
		'<table>\n\n<tr>\n<td>North</td><td>42</td>\n</tr>\n\n</table>',
	);
	t.true(
		html.includes(
			'<table><tbody><tr><td>North</td><td>42</td></tr></tbody></table>',
		),
	);
	t.notRegex(html, /No displayable HTML/);
});

test('SEC-15 inline active content is omitted without hiding its neighbours', t => {
	const html = render(
		'First <script>notVisible()</script> and <style>hidden</style> last.',
	);
	t.notRegex(html, /notVisible|hidden/);
	t.true(html.includes('First'));
	t.true(html.includes('last.'));
	t.true(render('Use a <form> to submit.').includes('to submit.'));
});

test('CHAT-05 SEC-15 unmatched inline tags stay literal without swallowing prose', t => {
	for (const tag of ['script', 'style']) {
		const html = render(`Use <${tag}> for **this** example.`);
		t.true(
			html.includes(`Use &lt;${tag}&gt; for <strong>this</strong> example.`),
		);
	}
});

test('SEC-15 inline script and style closing tags allow case and whitespace', t => {
	const html = render(
		'Before <script title="1 > 0">notVisible()</SCRIPT  > middle <style>hidden</Style\t> after.',
	);
	t.notRegex(html, /notVisible|hidden|<script|<style/i);
	t.true(html.includes('Before  middle  after.'));
	const list = render(
		'- Use <script> here.\n- Before <style>hidden</style > after.',
	);
	t.true(list.includes('Use &lt;script&gt; here.'));
	t.true(list.includes('Before  after.'));
	t.notRegex(list, /hidden|No displayable HTML/);
});

test('SEC-15 HTML anchors never gain the local opener from GFM autolinks', t => {
	const html = renderToStaticMarkup(
		createElement(
			LocalUrlContext.Provider,
			{value: () => {}},
			createElement(AgentMarkdown, {
				text: '<a href="http://localhost:4200">http://localhost:4200</a> and [report](http://localhost:4201)',
			}),
		),
	);
	t.is(html.match(/stream-local-link/g)?.length, 1);
	t.true(html.includes('open http://localhost:4201'));
	t.false(html.includes('open http://localhost:4200'));
});

test('SEC-04 malformed HTML cannot exhaust the parser stack in either view', t => {
	const deep = `${'<b>'.repeat(6000)}End`;
	for (const source of [`\`\`\`html\n${deep}\n\`\`\``, `<html>${deep}`]) {
		const html = render(source);
		t.true(html.includes('&lt;b&gt;End'));
		t.false(html.includes('tok-'));
	}
});
