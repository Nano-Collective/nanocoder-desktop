import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {resolveAttachments} from '@/main/files/attachments';
import type {FileService} from '@/main/files/file-service';
import {AgentMarkdown, LocalUrlContext} from '@/renderer/agent-markdown';
import {type AttachmentStore, addAttachment} from '@/renderer/attachments';
import {SentAttachments} from '@/renderer/sent-attachments';
import type {ProjectInfo} from '@/shared/ipc';

const image = {
	kind: 'image',
	data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	mimeType: 'image/png',
} as const;

test('CHAT-16 project and pasted pictures share the four-image limit in either order', t => {
	const file = {kind: 'file', path: 'chart.png'} as const;
	for (const pictures of [
		[file, image, image, image, image],
		[image, image, image, image, file],
	]) {
		let store: AttachmentStore = {};
		for (const picture of pictures)
			store = addAttachment(store, 'chat', picture);
		t.deepEqual(store.chat, pictures.slice(0, 4));
		const more = addAttachment(store, 'chat', {kind: 'file', path: 'notes.md'});
		t.is(more.chat.length, 5);
	}
});

test('CHAT-16 the live image has a preview identifier, never its bytes or file path', async t => {
	const {summary, blocks} = await resolveAttachments(
		{} as FileService,
		{trusted: true} as ProjectInfo,
		[image],
		false,
	);
	t.regex(JSON.stringify(summary), /"imageDigest":"[a-f0-9]{64}"/);
	t.false(JSON.stringify(summary).includes(image.data));
	t.deepEqual(blocks, [
		{type: 'image', data: image.data, mimeType: image.mimeType},
	]);
	const fallback = renderToStaticMarkup(
		createElement(SentAttachments, {attachmentSummary: summary}),
	);
	t.true(fallback.includes('image 1'));
	t.false(fallback.includes('<img'));
});

test('TERM-05 a local report has a globe and a discoverable target, not an inline host suffix', t => {
	const html = renderToStaticMarkup(
		createElement(
			LocalUrlContext.Provider,
			{value: () => {}},
			createElement(AgentMarkdown, {
				text: '[Open local report](http://127.0.0.1:4174/report) [site](https://example.org)',
			}),
		),
	);
	t.is(html.match(/<button/g)?.length, 1);
	t.true(html.includes('lucide-globe'));
	t.true(
		html.includes('title="open http://127.0.0.1:4174/report in the browser"'),
	);
	t.false(html.includes('(127.0.0.1:4174)'));
	t.notRegex(html, /example\.org/);
	t.notRegex(html, /<a\b/);
});
