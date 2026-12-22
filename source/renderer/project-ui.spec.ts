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
