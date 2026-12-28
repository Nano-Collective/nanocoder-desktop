import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ProjectsDialogBody} from '@/renderer/projects-dialog';
import {ProjectSwitch} from '@/renderer/recent-projects';
import {TrustFeedback} from '@/renderer/trust-feedback';
import type {ProjectInfo} from '@/shared/ipc';

const project: ProjectInfo = {
	id: '11111111-1111-4111-8111-111111111111',
	canonicalRoot: '/fixture/<script>secret</script>',
	sessionCwd: '/fixture/<script>secret</script>',
	displayName: '<script>fixture</script>',
	trusted: false,
	defaultMode: 'normal',
	availability: 'missing',
	createdAt: '2026-01-01T00:00:00.000Z',
	lastOpenedAt: '2026-01-01T00:00:00.000Z',
	scope: 'project',
};
const standaloneProject: ProjectInfo = {
	...project,
	id: '33333333-3333-4333-8333-333333333333',
	canonicalRoot: '/tmp/user-data/standalone',
	sessionCwd: '/tmp/user-data/standalone',
	displayName: 'Standalone',
	trusted: true,
	availability: 'available',
	scope: 'standalone',
};
const available: ProjectInfo = {
	...project,
	id: '22222222-2222-4222-8222-222222222222',
	canonicalRoot: '/fixture/ready',
	sessionCwd: '/fixture/ready',
	displayName: 'ready',
	availability: 'available',
};
const props = {
	projects: [project],
	activeProjectId: project.id,
	pending: false,
	onAdd: () => {},
	onOpen: () => {},
	onLocate: () => {},
};

test('the active folder and name share one session toggle with escaped text', t => {
	const html = renderToStaticMarkup(
		createElement(ProjectSwitch, {
			selected: project,
			expanded: true,
			pending: false,
			importReady: false,
			shortcut: '⌘N',
			onToggle() {},
			onNew() {},
			onFiles() {},
			onImport() {},
			onArchives() {},
			onProjectSettings() {},
			onOpen() {},
		}),
	);
	t.notRegex(html, /<script\b/i);
	t.true(html.includes('&lt;script&gt;fixture&lt;/script&gt;'));
	t.regex(
		html,
		/<button[^>]*class="project-switch"[^>]*aria-expanded="true"[^>]*>.*?project-switch-name/,
	);
	t.false(html.includes('aria-label="switch project"'));
	t.true(html.includes('aria-label="Project actions"'));
	t.is(html.match(/role="menuitem"/g)?.length, 7);
	t.regex(html, /role="menuitem"[^>]*>[\s\S]*?Project settings/);
	t.true(html.includes('Archived threads'));
	t.regex(
		html,
		/role="menuitem"[^>]*disabled[^>]*>[\s\S]*?Import saved sessions…/,
	);
});

test('standalone active lists Threads within Workspaces, keeps folder rows visible and offers Open a project folder', t => {
	const base = {
		selected: standaloneProject,
		standalone: standaloneProject,
		standaloneCount: 2,
		expanded: true,
		pending: false,
		importReady: false,
		shortcut: '⌘N',
		onToggle() {},
		onNew() {},
		onFiles() {},
		onImport() {},
		onArchives() {},
		onOpen() {},
		onAddFolder() {},
		children: createElement('div', null, 'standalone rail fixture'),
	};
	const emptyFolders = renderToStaticMarkup(
		createElement(ProjectSwitch, {...base, projects: []}),
	);
	t.true(
		emptyFolders.indexOf('standalone-section') >
			emptyFolders.indexOf('projects-heading'),
	);
	t.true(emptyFolders.includes('standalone rail fixture'));
	t.true(emptyFolders.includes('<span class="threads-count">2</span>'));
	t.false(emptyFolders.includes('Archived standalone threads'));
	t.true(emptyFolders.includes('aria-label="Sidebar view: Projects"'));
	t.false(emptyFolders.includes('Choose a project'));
	t.false(emptyFolders.includes('project-switch-name">Standalone<'));
	t.regex(
		emptyFolders,
		/class="projects-open-folder" data-empty="true"[^>]*>[\s\S]*?Open a project folder/,
	);

	const zeroCount = renderToStaticMarkup(
		createElement(ProjectSwitch, {...base, standaloneCount: 0, projects: []}),
	);
	t.false(zeroCount.includes('threads-count'));
	t.false(zeroCount.includes('Archived standalone threads'));
	t.true(zeroCount.includes('aria-label="Project options"'));

	const withFolders = renderToStaticMarkup(
		createElement(ProjectSwitch, {...base, projects: [available]}),
	);
	t.true(withFolders.includes('ready'));
	t.false(withFolders.includes('data-empty='));
	t.regex(
		withFolders,
		/class="projects-open-folder"[^>]*>[\s\S]*?Open a project folder/,
	);

	// On Welcome (no selected workspace), ProjectSwitch leaves recent folders to SidebarRecents so they are not duplicated.
	const onWelcome = renderToStaticMarkup(
		createElement(ProjectSwitch, {
			...base,
			selected: undefined,
			projects: [available],
		}),
	);
	t.true(onWelcome.includes('Choose a project'));
	t.false(onWelcome.includes('Expand ready chats'));
	t.false(onWelcome.includes('projects-open-folder'));
});

test('waiting for main disables every recent-project action and states the reason', t => {
	const html = renderToStaticMarkup(
		createElement(ProjectsDialogBody, {
			...props,
			projects: [project, available],
			pending: true,
		}),
	);
	const buttons = html.match(/<button[^>]*>/g) ?? [];
	t.is(buttons.length, 2);
	t.true(buttons.every(button => button.includes('disabled=""')));
	t.true(html.includes('waiting for the project request or native dialog'));
});

test('declined trust feedback is neutral, not a failure (ACP-20)', t => {
	const html = renderToStaticMarkup(
		createElement(TrustFeedback, {
			feedback: {
				status: 'untrusted',
				message: 'not opened. Directory ~/tide is not trusted.',
			},
		}),
	);
	t.false(html.includes('ui-card--failure'));
	t.false(html.includes('✕'));
	t.true(html.includes('○'));
});
