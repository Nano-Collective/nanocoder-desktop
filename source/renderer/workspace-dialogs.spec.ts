import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {archivedAge} from '@/renderer/archives-dialog';
import {capabilityRows} from '@/renderer/capabilities-dialog';
import type {WorkspaceDialog} from '@/renderer/overlay-model';
import {RuntimeDialogBody} from '@/renderer/runtime-dialog';
import {defaultWorkspaceSettings} from '@/renderer/settings-controller';
import {WorkspaceDialogs} from '@/renderer/workspace-dialogs';
import type {
	CapabilityGates,
	DiagnosticsSnapshot,
	NanocoderRuntime,
	ThreadInfo,
} from '@/shared/ipc';

const enabled = {enabled: true, reason: null} as const;
const gates: CapabilityGates = {
	projectId: '11111111-1111-4111-8111-111111111111',
	versionPolicy: {status: 'supported', version: '1.31.0', reason: null},
	features: {
		resume: enabled,
		close: {enabled: false, reason: 'the agent does not report close'},
		delete: enabled,
		list: enabled,
		rename: enabled,
		timeline: enabled,
		agentChanges: enabled,
		browserControl: {enabled: false, reason: 'milestone 3'},
		nanocoderBrowserOff: enabled,
		subagentTree: enabled,
	},
};
const runtime: NanocoderRuntime = {
	nodePath: '/usr/local/bin/node',
	nodeVersion: 'v22.1.0',
	cliPath: '/opt/nanocoder/dist/cli.js',
	version: '1.31.0',
	source: 'override',
};
const thread: ThreadInfo = {
	id: '33333333-3333-4333-8333-333333333333',
	projectId: gates.projectId,
	nanocoderSessionId: null,
	title: '<script>thread</script>',
	archiveState: 'archived',
	runState: 'ready',
	lastActivityAt: '2026-03-13T12:00:00.000Z',
	sessionCwd: '/fixture',
	mode: 'normal',
	viewOnlyReason: null,
};
const projectProps = {
	projects: [],
	activeProjectId: null,
	pending: false,
	onAdd() {},
	onOpen() {},
	onLocate() {},
};
const runtimeProps = {
	runtime: {ok: true as const, value: runtime},
	processState: null,
	projectRoot: '/fixture',
	gates,
	diagnosticsBusy: false,
	diagnosticsMessage: '',
	onCheckAgain() {},
	onCapabilities() {},
	onDiagnostics() {},
};

function dialogs(kind: WorkspaceDialog) {
	return {
		kind,
		usage: null,
		onClose() {},
		projects: projectProps,
		runtime: runtimeProps,
		capabilities: {gates, modelGate: null, agent: null, thread: null},
		archives: {
			threads: [thread],
			projectName: 'fixture',
			now: new Date('2026-03-20T12:00:00.000Z'),
			pending: false,
			onUnarchive() {},
			onBack() {},
		},
		diagnostics: null,
		settings: {
			settings: defaultWorkspaceSettings,
			saving: false,
			error: null,
			effectiveTheme: 'dark' as const,
			onChangeTheme() {},
			onUpdateSettings() {},
			browser: {
				projectId: null,
				setProfile() {},
				createProfile() {},
				deleteProfile() {},
				clearData() {},
				setAgentPaused() {},
				interruptAgent() {},
				forgetSite() {},
			},
			gates,
			retention: null,
			mac: false,
		},
	};
}

test('the model and mode row uses the reported model gate', t => {
	const modelGate = {
		enabled: false,
		reason: 'restart Nanocoder first',
	} as const;
	const rows = capabilityRows(gates, modelGate);
	t.deepEqual(rows[1]?.gate, modelGate);
});

test('archive ages are compact and never invented', t => {
	const now = new Date('2026-03-20T12:00');
	t.is(archivedAge('2026-03-20T08:00', now), 'today');
	t.is(archivedAge('2026-03-21T08:00', now), 'today');
	t.is(archivedAge('2026-03-19T11:00', now), '1 day ago');
	t.is(archivedAge('2026-03-16T12:00', now), '4 days ago');
	t.is(archivedAge('2026-03-13T23:55', now), '1 week ago');
	t.is(archivedAge('2026-02-20T12:00', now), '4 weeks ago');
	t.is(archivedAge('not a date', now), 'time unknown');
	t.is(archivedAge('2026-03-19T11:00', new Date(NaN)), 'time unknown');
});

test('REL-02 the runtime source is described truthfully for an override, the shipped bundle and a PATH lookup', t => {
	const label = (source: 'override' | 'bundled' | 'path') =>
		renderToStaticMarkup(
			createElement(RuntimeDialogBody, {
				...runtimeProps,
				runtime: {ok: true as const, value: {...runtime, source}},
			}),
		);
	t.true(label('override').includes('set by NANOCODER_DESKTOP_CLI'));
	t.true(label('bundled').includes('shipped with this app'));
	t.false(label('bundled').includes('found on this machine'));
	t.true(label('path').includes('found on this machine'));
});

test('each workspace dialog titles itself in the shared shell', t => {
	const snapshot: DiagnosticsSnapshot = {
		id: '44444444-4444-4444-8444-444444444444',
		projectId: gates.projectId,
		lines: ['line'],
		truncated: false,
	};
	const titles: Array<[WorkspaceDialog, string, string]> = [
		['usage', 'usage and stats', 'dialog-shell dialog-shell--usage'],
		['projects', 'your projects', 'dialog-shell projects-dialog'],
		['capabilities', 'capabilities, with reasons', 'dialog-shell'],
		['diagnostics', 'review captured diagnostics', 'dialog-shell'],
	];
	for (const [kind, title, shellClass] of titles) {
		const html = renderToStaticMarkup(
			createElement(WorkspaceDialogs, {
				...dialogs(kind),
				diagnostics: {snapshot, busy: false, message: '', onExport() {}},
			}),
		);
		t.true(html.includes(`class="${shellClass}"`), kind);
		t.false(html.includes('dialog-frame'), kind);
		t.true(html.includes(`>${title}</h2>`), kind);
		t.true(html.includes('aria-label="dismiss dialog"'), kind);
	}
	const runtimeHtml = renderToStaticMarkup(
		createElement(WorkspaceDialogs, dialogs('runtime')),
	);
	t.true(runtimeHtml.includes('review diagnostics'));
	t.is(
		renderToStaticMarkup(
			createElement(WorkspaceDialogs, dialogs('diagnostics')),
		),
		'',
	);
	const settingsHtml = renderToStaticMarkup(
		createElement(WorkspaceDialogs, dialogs('settings')),
	);
	t.true(settingsHtml.includes('class="app-shell dialog-shell--settings"'));
	t.true(settingsHtml.includes('>appearance</h2>'));
	t.true(settingsHtml.includes('aria-label="back to workspace"'));
	const profileHtml = renderToStaticMarkup(
		createElement(WorkspaceDialogs, dialogs('profile')),
	);
	t.true(profileHtml.includes('class="app-shell dialog-shell--settings"'));
	t.true(profileHtml.includes('>profile</h2>'));
});

test('#204 a dialog opened over settings keeps settings mounted and hidden underneath it', t => {
	const over = renderToStaticMarkup(
		createElement(WorkspaceDialogs, {
			...dialogs('capabilities'),
			returnTo: 'runtime',
		}),
	);
	t.true(over.includes('>capabilities, with reasons</h2>'));
	t.true(over.includes('<div class="settings-host" hidden="">'));
	t.true(over.includes('class="app-shell dialog-shell--settings"'));
	t.true(
		over.indexOf('capabilities, with reasons') < over.indexOf('settings-host'),
	);
	const alone = renderToStaticMarkup(
		createElement(WorkspaceDialogs, dialogs('capabilities')),
	);
	t.false(alone.includes('settings-host'));
	const settings = renderToStaticMarkup(
		createElement(WorkspaceDialogs, dialogs('settings')),
	);
	t.true(settings.includes('<div class="settings-host">'));
});
