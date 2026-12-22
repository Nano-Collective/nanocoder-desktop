import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AppShell} from '@/renderer/app-shell';

test('the workbench preserves plain children with an explicit return action', t => {
	const html = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			statusBadges: null,
			children: 'chat fixture',
			workbench: {
				title: 'fixture panel',
				children: 'panel fixture',
				onClose() {},
			},
		}),
	);
	t.true(html.includes('data-shell-slot="workbench"'));
	t.true(html.includes('data-focus-region="workbench"'));
	t.regex(html, /aria-label="(close panel|back to chat)"/);
	t.true(html.includes('panel fixture'));
});

test('CHAT-08 restoring replaces the previous transcript and keeps the draft mounted', t => {
	const html = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			loadingConversation: true,
			children: 'previous chat',
			composer: 'draft fixture',
		}),
	);
	t.regex(html, /role="status" class="ui-loading stream-restoring"/);
	t.true(html.includes('Loading conversation…'));
	t.false(html.includes('previous chat'));
	t.true(html.includes('draft fixture'));
});

test('one sidebar toggle follows the app title in normal and expanded views', t => {
	const normal = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			threadTitle: 'fixture thread',
			children: null,
		}),
	);
	t.regex(
		normal,
		/class="shell-brand-title">Nanocoder<\/h1><button[^>]*class="shell-rail-toggle"[^>]*aria-label="collapse sidebar"/,
	);
	t.is(normal.split('class="shell-rail-toggle"').length - 1, 1);

	const expanded = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			threadTitle: 'fixture thread',
			children: 'chat',
			workbench: {
				title: 'files',
				children: 'panel',
				expanded: true,
				onClose() {},
				onToggleFullscreen() {},
			},
		}),
	);
	t.false(expanded.includes('class="shell-title-bar"'));
	t.regex(
		expanded,
		/class="shell-brand-title">Nanocoder<\/h1><button[^>]*class="shell-rail-toggle"[^>]*aria-label="collapse sidebar"/,
	);
	t.is(expanded.split('class="shell-rail-toggle"').length - 1, 1);
});
