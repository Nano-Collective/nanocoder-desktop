import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThreadRail} from '@/renderer/thread-rail';
import type {ThreadInfo} from '@/shared/ipc';

const thread: ThreadInfo = {
	id: 'fixture-thread',
	projectId: 'fixture-project',
	nanocoderSessionId: null,
	title: 'fixture thread',
	archiveState: 'active',
	runState: 'ready',
	lastActivityAt: new Date(2026, 9, 29, 12).toISOString(),
	sessionCwd: '/fixture/project',
	mode: 'normal',
	viewOnlyReason: null,
};
const props: Parameters<typeof ThreadRail>[0] = {
	projectId: thread.projectId,
	threads: [thread],
	activeThreadId: thread.id,
	pending: false,
	now: new Date(2026, 9, 29, 13),
	onOpen: () => {},
};
const render = (patch: Partial<typeof props> = {}) =>
	renderToStaticMarkup(createElement(ThreadRail, {...props, ...patch}));

test('archived rows stay out of the rail (CHAT-13, A-03)', t => {
	const archived = {
		...thread,
		id: 'archived',
		title: 'fixture archived',
		archiveState: 'archived' as const,
	};
	const html = render({threads: [thread, archived]});
	t.false(html.includes('sidebar-link'));
	t.false(html.includes('fixture archived'));
	t.false(html.includes('aria-label="archived threads"'));
	t.false(html.includes('thread-archived'));
	t.false(html.includes('aria-expanded'));
});
