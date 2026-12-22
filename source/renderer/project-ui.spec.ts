import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	ProjectsDialogBody,
	ProjectsDialogFooter,
} from '@/renderer/projects-dialog';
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
	t.is(html.match(/role="menuitem"/g)?.length, 6);
	t.true(html.includes('Archived threads'));
	t.regex(
		html,
		/role="menuitem"[^>]*disabled[^>]*>[\s\S]*?Import saved sessions…/,
	);
});

test('the projects heading adds a folder directly and says why when it cannot', t => {
	const base = {
		selected: undefined,
		expanded: false,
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
	};
	const heading = (html: string) =>
		html.match(/<div class="projects-heading">.*?<\/div>/)?.[0] ?? '';
	const ready = heading(
		renderToStaticMarkup(createElement(ProjectSwitch, base)),
	);
	t.regex(
		ready,
		/<button type="button" class="projects-add" aria-label="Add a project folder" title="Add a project folder">.*?<\/button><button[^>]*aria-label="Manage projects"/,
	);
	const blocked = heading(
		renderToStaticMarkup(
			createElement(ProjectSwitch, {
				...base,
				addFolderReason: 'Nanocoder runtime is not available',
			}),
		),
	);
	t.regex(
		blocked,
		/class="projects-add" aria-label="Add a project folder" title="Nanocoder runtime is not available" disabled=""/,
	);
	const without = heading(
		renderToStaticMarkup(
			createElement(ProjectSwitch, {...base, onAddFolder: undefined}),
		),
	);
	t.false(without.includes('projects-add'));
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
	t.regex(
		emptyFolders,
		/class="sidebar-link"[^>]*aria-label="Archived standalone threads"/,
	);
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
	t.true(zeroCount.includes('Archived standalone threads'));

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

test('recent projects escape names and paths and explain why missing roots cannot open', t => {
	const html = renderToStaticMarkup(createElement(ProjectsDialogBody, props));
	t.notRegex(html, /<script\b/i);
	t.true(html.includes('&lt;script&gt;fixture&lt;/script&gt;'));
	t.true(
		html.includes('class="projects-dialog-root" title="/fixture/&lt;script'),
	);
	t.true(html.includes('· folder missing</span>'));
	t.true(html.includes('aria-describedby="projects-dialog-meta-0"'));
	t.true(html.includes('id="projects-dialog-meta-0"'));
	t.false(html.includes('locate it before opening'));
	t.true(html.includes('aria-current="true"'));
	const buttons = html.match(/<button[^>]*>/g) ?? [];
	t.is(buttons.length, 1);
	t.true(buttons[0]?.includes('aria-label="locate '));
	t.false(buttons[0]?.includes('disabled=""'));
	t.false(html.includes('aria-label="open '));
});

test('an available project is the current row and opens by its own action', t => {
	const html = renderToStaticMarkup(
		createElement(ProjectsDialogBody, {
			...props,
			projects: [available],
			activeProjectId: available.id,
		}),
	);
	t.true(html.includes('aria-current="true"'));
	t.true(html.includes('aria-label="open ready"'));
	t.true(html.includes('✓'));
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

test('an empty recent list says so inside the recent projects region', t => {
	const html = renderToStaticMarkup(
		createElement(ProjectsDialogBody, {
			...props,
			projects: [],
			activeProjectId: null,
		}),
	);
	t.true(
		html.includes(
			'<section aria-label="recent projects"><p>no recent projects</p></section>',
		),
	);
});

test('trust feedback escapes messages and never offers a renderer trust-grant action', t => {
	for (const status of ['ready', 'cancelled', 'untrusted', 'failed'] as const) {
		const html = renderToStaticMarkup(
			createElement(TrustFeedback, {
				feedback: {status, message: '<script>fixture</script>'},
			}),
		);
		t.notRegex(html, /<script\b/i);
		t.false(html.includes('<button'));
		t.true(html.includes(`role="${status === 'failed' ? 'alert' : 'status'}"`));
	}
	t.is(
		renderToStaticMarkup(createElement(TrustFeedback, {feedback: null})),
		'',
	);
});

test('trust feedback offers a dismiss button only when it can be dismissed', t => {
	const feedback = {status: 'ready', message: 'project ready: a'} as const;
	const dismissible = renderToStaticMarkup(
		createElement(TrustFeedback, {feedback, onDismiss: () => undefined}),
	);
	t.regex(dismissible, /aria-label="dismiss notice"/);
	t.false(
		renderToStaticMarkup(createElement(TrustFeedback, {feedback})).includes(
			'dismiss notice',
		),
	);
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

test('while the runtime is missing, the projects dialog offers its setup step instead of adding a folder (CHAT-15)', t => {
	const setup = {
		label: 'set up Nanocoder',
		reason: 'Nanocoder is not installed or not on PATH',
		steps: 'source' as const,
	};
	const add = renderToStaticMarkup(
		createElement(ProjectsDialogFooter, {pending: false, onAdd() {}}),
	);
	t.true(add.includes('add project folder'));
	const footer = renderToStaticMarkup(
		createElement(ProjectsDialogFooter, {
			pending: false,
			onAdd() {},
			setup,
			onSetup() {},
		}),
	);
	t.false(footer.includes('add project folder'));
	t.true(footer.includes('>set up Nanocoder</button>'));
	const body = renderToStaticMarkup(
		createElement(ProjectsDialogBody, {...props, setup}),
	);
	t.true(body.includes(`<p role="status">${setup.reason}</p>`));
});

test('a runtime refusal that installing cannot fix keeps the add folder route', t => {
	const setup = {
		label: 'review runtime' as const,
		reason: 'The project root is unavailable',
		steps: null,
	};
	const footer = renderToStaticMarkup(
		createElement(ProjectsDialogFooter, {
			pending: false,
			onAdd() {},
			setup,
			onSetup() {},
		}),
	);
	t.true(footer.includes('add project folder'));
	t.false(
		renderToStaticMarkup(
			createElement(ProjectsDialogBody, {...props, setup}),
		).includes(setup.reason),
	);
});
