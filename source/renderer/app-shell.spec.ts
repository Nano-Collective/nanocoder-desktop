import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AppShell} from '@/renderer/app-shell';
import {workbenchSplitLayout} from '@/renderer/shell-frame';

test('shell slots preserve plain child components without extra controls', t => {
	const html = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			statusBadges: createElement('span', null, 'idle'),
			projectRail: createElement('article', null, 'recent project fixture'),
			streamTools: createElement('section', null, 'diagnostics fixture'),
			composer: createElement('form', null, 'composer fixture'),
			children: createElement('ol', null, 'transcript fixture'),
		}),
	);
	for (const text of [
		'recent project fixture',
		'diagnostics fixture',
		'composer fixture',
		'transcript fixture',
	])
		t.true(html.includes(text));
	t.true(html.includes('data-shell-slot="project-rail"'));
	t.true(html.includes('data-shell-slot="stream-tools"'));
	t.true(html.includes('data-focus-region="rail"'));
	t.true(html.includes('data-focus-region="transcript"'));
	t.regex(html, /data-region-focus-target=""[^>]*aria-label="conversation"/);
	t.true(html.includes('data-focus-region="composer"'));
	t.false(html.includes('project list not built yet'));
	t.false(html.includes('thread list not built yet'));
	t.is(html.split('<button').length - 1, 1);
	t.true(html.includes('aria-label="hide sidebar"'));
});

test('unused later shell slots render no placeholders or pretend actions', t => {
	const html = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			statusBadges: null,
			children: null,
		}),
	);
	for (const label of [
		'session tabs · not built yet',
		'project list not built yet',
		'files and review are not built yet',
		'palette not built yet',
	])
		t.false(html.includes(label));
	t.false(html.includes('class="shell-placeholder'));
	t.false(html.includes('role="tab"'));
	t.false(html.includes('bottom-panel'));
});

test('header shows the thread identity, and the thread actions button only when wired', t => {
	const thread = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			threadTitle: 'fixture thread',
			children: null,
		}),
	);
	t.false(thread.includes('shell-breadcrumb'));
	t.true(thread.includes('fixture thread'));
	t.false(thread.includes('aria-label="thread actions"'));
	const wired = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			threadTitle: 'fixture thread',
			threadScope: 'standalone',
			onOpenThreadMenu() {},
			children: null,
		}),
	);
	t.true(wired.includes('shell-breadcrumb'));
	t.true(wired.includes('· standalone'));
	t.true(wired.includes('aria-label="thread actions"'));
	t.true(wired.includes('aria-haspopup="dialog"'));
	const welcome = renderToStaticMarkup(
		createElement(AppShell, {title: 'Nanocoder', children: null}),
	);
	t.true(welcome.includes('local workspace'));
	t.true(welcome.includes('your projects'));
	t.false(welcome.includes('thread actions'));
});

test('composer placement defaults to the bottom and passes the centred state through', t => {
	const bottom = renderToStaticMarkup(
		createElement(AppShell, {title: 'Nanocoder', children: null}),
	);
	t.true(bottom.includes('data-composer-placement="bottom"'));
	const centred = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			composerPlacement: 'centred',
			children: null,
		}),
	);
	t.true(centred.includes('data-composer-placement="centred"'));
});

test('sidebar footer renders only when it has content', t => {
	const withFooter = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			sidebarFooter: createElement('span', null, 'footer fixture'),
			children: null,
		}),
	);
	t.true(withFooter.includes('shell-sidebar-footer'));
	t.true(withFooter.includes('footer fixture'));
	const without = renderToStaticMarkup(
		createElement(AppShell, {title: 'Nanocoder', children: null}),
	);
	t.false(without.includes('shell-sidebar-footer'));
});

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

test('a pending project switch keeps the workbench mounted but inert', t => {
	const html = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			statusBadges: null,
			children: 'chat fixture',
			workbench: {
				title: 'files and review',
				children: 'editor fixture',
				onClose() {},
				inert: true,
			},
		}),
	);
	t.true(html.includes('id="workspace-workbench"'));
	t.true(html.includes('editor fixture'));
	t.true(html.includes('inert=""'));
	t.true(html.includes('aria-busy="true"'));
});

test('an expanded workbench covers the chat at any width and uses the shared collapse control', t => {
	const render = (expanded: boolean) =>
		renderToStaticMarkup(
			createElement(AppShell, {
				title: 'Nanocoder',
				statusBadges: null,
				children: 'chat fixture',
				workbench: {
					title: 'files and review',
					children: 'editor fixture',
					onClose() {},
					expanded,
					onToggleFullscreen() {},
				},
			}),
		);
	const expanded = render(true);
	t.true(expanded.includes('data-takeover="true"'));
	t.true(expanded.includes('data-split="false"'));
	t.true(expanded.includes('data-expanded="true"'));
	t.true(expanded.includes('aria-label="exit full screen"'));
	t.false(expanded.includes('>show chat<'));
	t.true(expanded.includes('aria-label="close panel"'));
	const split = render(false);
	t.true(split.includes('data-takeover="false"'));
	t.true(split.includes('aria-label="full screen panel"'));
});

test.serial(
	'saved panel sizes are kept between the minimum and maximum the handles use (R2-02)',
	t => {
		const render = (saved: unknown) => {
			Object.assign(globalThis, {
				localStorage: {getItem: () => JSON.stringify(saved), setItem() {}},
			});
			return renderToStaticMarkup(
				createElement(AppShell, {
					title: 'Nanocoder',
					statusBadges: null,
					children: null,
				}),
			);
		};
		try {
			// A 1280 by 800 viewport reserves the pane gutters before clamping each handle.
			const small = render({rail: 1, workbench: 1});
			t.true(small.includes('--shell-rail-width:260px'));
			t.true(small.includes('--shell-workbench-width:440px'));
			t.regex(
				small,
				/aria-label="resize sidebar"[^>]*aria-valuenow="260" aria-valuemin="260"/,
			);
			const large = render({rail: 99999, workbench: 99999});
			t.true(large.includes('--shell-rail-width:420px'));
			t.true(large.includes('--shell-workbench-width:440px'));
			const ordinary = render({rail: 300, workbench: 500});
			t.true(ordinary.includes('--shell-rail-width:300px'));
			t.true(ordinary.includes('--shell-workbench-width:500px'));
			t.true(render({}).includes('--shell-rail-width:260px'));
			Object.assign(globalThis, {innerWidth: 841});
			t.regex(
				render({}),
				/aria-label="resize sidebar"[^>]*aria-valuenow="260"/,
			);
		} finally {
			Reflect.deleteProperty(globalThis, 'innerWidth');
			Reflect.deleteProperty(globalThis, 'localStorage');
		}
	},
);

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

test('workbenchSplitLayout computes split eligibility from the visible canvas', t => {
	const hiddenAt1040 = workbenchSplitLayout({
		viewportWidth: 1040,
		railWidth: 260,
		railHidden: true,
		paneGutter: 5,
	});
	t.false(hiddenAt1040.narrow);
	t.is(hiddenAt1040.splitWidth, 1040);
	t.is(hiddenAt1040.workbenchMax, 620);
	t.is(hiddenAt1040.workbenchSize, 468);

	const visibleAt1040 = workbenchSplitLayout({
		viewportWidth: 1040,
		railWidth: 260,
		railHidden: false,
		paneGutter: 5,
	});
	t.true(visibleAt1040.narrow);
	t.is(visibleAt1040.splitWidth, 775);

	const exactMinimaHidden = workbenchSplitLayout({
		viewportWidth: 860,
		railWidth: 260,
		railHidden: true,
		paneGutter: 5,
	});
	t.false(exactMinimaHidden.narrow);
	t.is(exactMinimaHidden.workbenchSize, 440);

	const belowMinimaHidden = workbenchSplitLayout({
		viewportWidth: 859,
		railWidth: 260,
		railHidden: true,
		paneGutter: 5,
	});
	t.true(belowMinimaHidden.narrow);

	const narrowViewportHidden = workbenchSplitLayout({
		viewportWidth: 840,
		railWidth: 260,
		railHidden: true,
		paneGutter: 5,
	});
	t.true(narrowViewportHidden.narrow);

	const wideRailVisible = workbenchSplitLayout({
		viewportWidth: 1200,
		railWidth: 400,
		railHidden: false,
		paneGutter: 5,
	});
	t.true(wideRailVisible.narrow);

	const wideRailHidden = workbenchSplitLayout({
		viewportWidth: 1200,
		railWidth: 400,
		railHidden: true,
		paneGutter: 5,
	});
	t.false(wideRailHidden.narrow);
});

test('sidebar toggle renders inside the visible header in normal and expanded views', t => {
	const normal = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			threadTitle: 'fixture thread',
			children: null,
		}),
	);
	t.regex(
		normal,
		/<header class="shell-title-bar">[\s\S]*class="shell-rail-toggle"[^>]*aria-label="hide sidebar"[\s\S]*<\/header>/,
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
		/<header class="shell-workbench-header">[\s\S]*class="shell-rail-toggle"[^>]*aria-label="hide sidebar"[\s\S]*<\/header>/,
	);
	t.is(expanded.split('class="shell-rail-toggle"').length - 1, 1);
});

test('a stage renders after the composer footer and receives that footer to keep the backdrop quiet behind it', t => {
	let received: unknown;
	const html = renderToStaticMarkup(
		createElement(AppShell, {
			title: 'Nanocoder',
			composerPlacement: 'centred',
			composer: createElement('form', null, 'composer fixture'),
			stage: footer => {
				received = footer;
				return createElement('p', null, 'stage fixture');
			},
			children: null,
		}),
	);
	t.true(html.includes('data-stage=""'));
	t.regex(
		html,
		/class="shell-conversation-footer">.*composer fixture.*<\/div><div class="shell-stage"><p>stage fixture<\/p><\/div><\/main>/,
	);
	t.deepEqual(Object.keys(received as object), ['current']);
	const plain = renderToStaticMarkup(
		createElement(AppShell, {title: 'Nanocoder', children: null}),
	);
	t.false(plain.includes('data-stage'));
	t.false(plain.includes('shell-stage'));
});
