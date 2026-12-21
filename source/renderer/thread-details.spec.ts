import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {previousAgentRuns, ThreadDetailsBody} from '@/renderer/thread-details';
import type {TranscriptStore} from '@/renderer/use-threads';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

test('previous agents include reported history and finished runs in the selected transcript', t => {
	t.deepEqual(
		previousAgentRuns({
			permissions: [],
			items: [
				{kind: 'subagent', id: 'older', title: 'Explorer', state: 'running'},
				{kind: 'user', text: 'review the patch'},
				{
					kind: 'tool',
					id: 'historical',
					title: '',
					status: 'pending',
					delegation: {history: true, role: 'Reviewer'},
				},
				{kind: 'subagent', id: 'live', title: 'Builder', state: 'running'},
				{kind: 'subagent', id: 'done', title: 'Explorer', state: 'idle'},
				{kind: 'user', text: 'review again'},
				{
					kind: 'tool',
					id: 'historical',
					title: '',
					status: 'completed',
					delegation: {history: false, role: 'Reviewer'},
				},
				{kind: 'agent', text: 'Nanocoder reply'},
			],
		}),
		[
			{key: 'tool:historical:1', label: 'Reviewer'},
			{key: 'subagent:done:0', label: 'Explorer'},
			{key: 'tool:historical:0', label: 'Reviewer'},
		],
	);
});

test('an empty transcript has no previous agents', t => {
	t.deepEqual(previousAgentRuns({permissions: [], items: []}), []);
});

const emptyStore: TranscriptStore = {
	subscribeTranscript: () => () => {},
	getTranscript: () => ({permissions: [], items: []}),
};

const baseThread: ThreadInfo = {
	id: 'thread-1',
	projectId: 'project-1',
	title: 'Quick question',
	nanocoderSessionId: 'session-1',
	mode: 'normal',
	runState: 'ready',
	archiveState: 'active',
	createdAt: '2026-01-01T00:00:00.000Z',
	lastActivityAt: '2026-01-01T00:00:00.000Z',
};

const baseProject: ProjectInfo = {
	id: 'project-1',
	canonicalRoot: '/tmp/user-data/standalone',
	sessionCwd: '/tmp/user-data/standalone',
	displayName: 'Standalone',
	trusted: true,
	defaultMode: 'normal',
	availability: 'available',
	createdAt: '2026-01-01T00:00:00.000Z',
	lastOpenedAt: '2026-01-01T00:00:00.000Z',
	scope: 'standalone',
};

test('standalone thread details omit the internal folder path, Git status and file checkpoints', t => {
	const html = renderToStaticMarkup(
		createElement(ThreadDetailsBody, {
			project: baseProject,
			thread: baseThread,
			transcripts: emptyStore,
			agents: [],
			openRevision: 1,
			onBranch() {},
			onHistoryOpen() {},
			onOpenReview() {},
		}),
	);
	t.true(html.includes('No project folder attached'));
	t.false(html.includes('/tmp/user-data/standalone'));
	t.false(html.includes('reading Git status'));
	t.false(html.includes('File checkpoints'));
	t.true(html.includes('Previous agents'));
	t.true(html.includes('Search loaded conversations'));
	t.true(html.includes('active standalone threads'));
});

test('folder project thread details keep the root path, Git status and file checkpoints', t => {
	const folder: ProjectInfo = {
		...baseProject,
		canonicalRoot: '/workspace/demo',
		sessionCwd: '/workspace/demo',
		displayName: 'demo',
		scope: 'project',
	};
	const html = renderToStaticMarkup(
		createElement(ThreadDetailsBody, {
			project: folder,
			thread: baseThread,
			transcripts: emptyStore,
			agents: [],
			openRevision: 1,
			onBranch() {},
			onHistoryOpen() {},
			onOpenReview() {},
		}),
	);
	t.false(html.includes('No project folder attached'));
	t.true(html.includes('/workspace/demo'));
	t.true(html.includes('reading Git status'));
	t.true(html.includes('File checkpoints'));
	t.true(html.includes('active project threads'));
});
