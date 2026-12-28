import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {DialogApi, ThreadDialog} from '@/renderer/overlay-model';
import {organiseThread} from '@/renderer/sidebar-organisation';
import {projectTurnReason} from '@/renderer/thread-actions';
import {
	type ThreadDialogActions,
	type ThreadDialogData,
	ThreadDialogs,
} from '@/renderer/thread-dialogs';
import type {ThreadInfo} from '@/shared/ipc';

const thread: ThreadInfo = {
	id: 'fixture-thread',
	projectId: 'fixture-project',
	nanocoderSessionId: null,
	title: 'fixture thread',
	archiveState: 'active',
	runState: 'ready',
	lastActivityAt: '2026-10-29T00:00:00.000Z',
	sessionCwd: '/fixture/project',
	mode: 'normal',
	viewOnlyReason: null,
};

const actions: ThreadDialogActions = {
	rename: async () => true,
	archive: async () => true,
	remove: async () => true,
	deleteHistory: async () => true,
};

const api: DialogApi = {
	open() {},
	close() {},
};

function render(
	request: ThreadDialog,
	overrides: Partial<ThreadDialogData> = {},
	threads: ThreadInfo[] = [thread],
) {
	const data: ThreadDialogData = {
		threads,
		projectName: 'tide',
		pending: false,
		projectBusy: false,
		actions,
		...overrides,
	};
	return renderToStaticMarkup(
		createElement(ThreadDialogs, {request, data, api}),
	);
}

function count(html: string, text: string) {
	return html.split(text).length - 1;
}

test('CHAT-03 other projects offer organisation only and approvals cannot be put away', t => {
	const request = {kind: 'thread-menu', threadId: thread.id} as const;
	const sidebar = {
		byId: new Map([
			[thread.id, organiseThread(thread, {}, 0, false, false, false)],
		]),
		reopen() {},
		move() {},
		update() {},
	};
	const other = render(request, {sidebar}, []);
	t.true(other.includes('Pin thread'));
	t.false(other.includes('rename…'));
	t.false(other.includes('delete Nanocoder history…'));
	t.is(render({kind: 'remove', threadId: thread.id}, {sidebar}, []), '');
	const waiting = render(request, {sidebar}, [
		{...thread, runState: 'waiting-approval'},
	]);
	t.false(waiting.includes('Pin thread'));
	t.true(waiting.includes('wait for this thread to finish'));
	t.is(count(waiting, 'disabled=""'), 4);
});

test('thread menu busy state shows the refusal once and disables every action (E-35)', t => {
	const html = render(
		{kind: 'thread-menu', threadId: thread.id},
		{projectBusy: true},
	);
	t.is(count(html, projectTurnReason), 1);
	t.is(count(html, 'disabled=""'), 4);
	t.false(html.includes('deleting history always needs its own confirmation.'));
});

test('rename shows the manual title precedence note and disables save for a busy project (E-22)', t => {
	const idle = render({kind: 'rename', threadId: thread.id});
	t.true(idle.includes('Desktop keeps your title'));
	t.true(idle.includes('save title'));
	t.false(idle.includes('disabled=""'));
	const busy = render(
		{kind: 'rename', threadId: thread.id},
		{projectBusy: true},
	);
	t.true(busy.includes(projectTurnReason));
	t.true(busy.includes('disabled=""'));
});

test('archive confirmation holds initial focus on cancel and names the desktop-only effect (B1, E-02)', t => {
	const html = render({kind: 'archive', threadId: thread.id});
	t.true(html.includes('archive this thread?'));
	t.true(
		html.includes(
			'<strong>fixture thread</strong> to archived threads in tide',
		),
	);
	t.true(html.includes('Nanocoder keeps its history.'));
	t.regex(html, /data-autofocus[^>]*>cancel</);
});

test('remove confirmation states that Nanocoder history stays put (B1, E-03)', t => {
	const html = render({kind: 'remove', threadId: thread.id});
	t.true(html.includes('remove this thread from desktop?'));
	t.true(html.includes('<strong>fixture thread</strong> from tide'));
	t.true(html.includes('saved chat history stays in Nanocoder.'));
	t.regex(html, /data-autofocus[^>]*>cancel</);
	t.true(html.includes('remove from desktop'));
});
