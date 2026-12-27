import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	changedFiles,
	previousAgentRuns,
	ThreadDetails,
	ThreadDetailsBody,
} from '@/renderer/thread-details';
import {useLocalTasks} from '@/renderer/use-local-tasks';
import type {TranscriptStore} from '@/renderer/use-threads';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';
import type {ReviewEntry} from '@/shared/review';

test('GIT-03: the details total counts net changes once and hides incomplete totals', t => {
	const staged: ReviewEntry = {
		path: 'staged.ts',
		oldPath: null,
		touched: false,
		conflicted: false,
		untracked: false,
		staged: 'modified',
		unstaged: 'none',
		stagedCounts: {added: 7, removed: 2},
	};
	const mixed: ReviewEntry = {
		...staged,
		path: 'both.ts',
		unstaged: 'modified',
		unstagedCounts: {added: 3, removed: 6},
		netCounts: {added: 2, removed: 1},
	};
	t.deepEqual(changedFiles([staged, mixed], 0).total, {added: 9, removed: 3});
	t.is(changedFiles([{...mixed, netCounts: undefined}], 0).total, null);
	t.is(changedFiles([staged, {...mixed, conflicted: true}], 0).total, null);
	t.is(changedFiles([{...staged, untracked: true}], 0).total, null);
	t.is(changedFiles([staged], 1).total, null);
	t.is(changedFiles([], 0).total, null);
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

test('DEC-58: Thread details exposes notes only for the matching project folder', t => {
	const render = (project: ProjectInfo) => {
		function Details() {
			const tasks = useLocalTasks([project], {});
			return createElement(ThreadDetails, {
				project,
				thread: baseThread,
				transcripts: emptyStore,
				tasks: {
					...tasks,
					notes: {[project.id]: {root: '/workspace/demo', text: 'Local note'}},
				},
				comparison: 'Compare worktrees',
				contextPanel: () => 'Chat context',
				onManageTasks() {},
				reviewOpen: false,
				onToggleReview() {},
			});
		}
		return renderToStaticMarkup(createElement(Details));
	};
	const folder = {
		...baseProject,
		scope: 'project' as const,
		canonicalRoot: '/workspace/demo',
	};
	const html = render(folder);
	t.regex(html, /aria-label="Project notes"/);
	t.true(html.includes('Local note'));
	t.true(html.includes('Compare worktrees'));
	t.true(html.includes('Chat context'));
	t.notRegex(html, /Activity history|Activity inbox|Chat inbox/);
	t.false(render({...folder, canonicalRoot: '/moved'}).includes('Local note'));
	t.false(render({...folder, trusted: false}).includes('Chat context'));
	t.notRegex(
		render(baseProject),
		/Project notes|Chat context|Compare worktrees/,
	);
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
			reviewOpen: false,
			onToggleReview() {},
		}),
	);
	t.false(html.includes('No project folder attached'));
	t.true(html.includes('/workspace/demo'));
	t.true(html.includes('reading Git status'));
	t.true(html.includes('File checkpoints'));
	t.true(html.includes('active project threads'));
});
