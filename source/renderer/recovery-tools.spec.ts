import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	blockedSendReason,
	RecoveryTools,
	sanitiseStandaloneReason,
} from '@/renderer/recovery-tools';
import type {SupervisorState} from '@/shared/ipc';

const failure = 'redacted turn error';
const unused = () => Promise.reject(new Error('static markup never acts'));

function supervisor(status: SupervisorState['status']): SupervisorState {
	return {
		projectId: 'project-fixture',
		status,
		reason: null,
		runtime: null,
		agent: null,
		gates: null,
		activeThreadId: null,
		exit: null,
		restart: {attempt: 0, limit: 3, nextAttemptAt: null},
	};
}

function render(state: SupervisorState | null, turnFailure: string | null) {
	return renderToStaticMarkup(
		createElement(RecoveryTools, {
			state,
			turnFailure,
			onRetry: unused,
			onDiagnostics() {},
			diagnosticsBusy: false,
			diagnosticsMessage: '',
		}),
	);
}

const count = (html: string, text: string) => html.split(text).length - 1;

test('a failed turn announces its reason once and keeps distinct recovery stages', t => {
	for (const status of ['failed', 'untrusted', 'unsupported'] as const) {
		const state = supervisor(status);
		const same = render({...state, reason: failure}, failure);
		t.is(count(same, 'role="alert"'), 1);
		t.is(count(same, failure), 1);
		const next = render({...state, reason: 'restart refused'}, failure);
		t.is(count(next, failure), 1);
		t.is(count(next, 'restart refused'), 1);
	}
});

test('an idle process exit explains what stopped, and a failed turn keeps its own warning', t => {
	const state = {
		...supervisor('failed'),
		exit: {code: 3, signal: null},
		reason: 'Start the project again when you are ready.',
	};
	const idle = render(state, null);
	t.true(idle.includes('Nanocoder exited unexpectedly'));
	t.true(idle.includes('exit code 3'));
	t.true(idle.includes(state.reason));
	const stoppedTurn = render(state, failure);
	t.false(stoppedTurn.includes('Nanocoder exited unexpectedly'));
	t.is(count(stoppedTurn, failure), 1);
	t.true(stoppedTurn.includes('exit code 3'));
});

test('a turn failure with a ready or absent process shows one standalone alert', t => {
	for (const state of [supervisor('ready'), null]) {
		const html = render(state, failure);
		t.is(count(html, 'role="alert"'), 1);
		t.is(count(html, failure), 1);
		t.true(html.includes('your thread and unsent draft are still here.'));
	}
});

function renderWithNew(status: SupervisorState['status'], newPending = false) {
	return renderToStaticMarkup(
		createElement(RecoveryTools, {
			state: supervisor(status),
			turnFailure: null,
			onRetry: unused,
			onDiagnostics() {},
			diagnosticsBusy: false,
			diagnosticsMessage: '',
			onNew() {},
			newPending,
		}),
	);
}

test('a failed process offers a metadata-only new thread after diagnostics, refused with its reason while a thread request is pending', t => {
	const idle = renderWithNew('failed');
	t.true(idle.includes('start a new thread'));
	t.true(
		idle.indexOf('review diagnostics') < idle.indexOf('start a new thread'),
	);
	t.false(idle.includes('waiting for the thread request'));
	const pending = renderWithNew('failed', true);
	t.true(pending.includes('waiting for the thread request or native dialog'));
	const button =
		pending
			.split('<button')
			.find(part => part.includes('start a new thread')) ?? '';
	t.true(button.includes('disabled=""'));
});

test('a process that is not failed offers no new thread action', t => {
	t.false(renderWithNew('ready').includes('start a new thread'));
});

test('a refusal that starting again cannot fix offers no retry but keeps diagnostics', t => {
	const state = {...supervisor('failed'), reason: 'inside this project'};
	const retryable = render(state, null);
	t.true(retryable.includes('retry Nanocoder'));
	const blocked = render({...state, retry: false}, null);
	t.false(blocked.includes('retry Nanocoder'));
	t.true(blocked.includes('review diagnostics'));
	t.true(blocked.includes('inside this project'));
});

test('Nanocoder shows a spinner while starting or stopping', t => {
	for (const status of ['starting', 'stopping'] as const) {
		const html = render(supervisor(status), null);
		t.true(html.includes('ui-loading-mark'));
		t.true(html.toLowerCase().includes(`${status} nanocoder`));
	}
	t.false(render(supervisor('failed'), null).includes('ui-loading-mark'));
});

test('startup shows a single status without a recovery card or actions', t => {
	const html = render(supervisor('starting'), null);
	t.is(count(html, 'role="status"'), 1);
	t.false(html.includes('ui-card'));
	t.false(html.includes('<button'));
});

const setup = {
	label: 'set up Nanocoder',
	reason: 'Nanocoder is not installed or not on PATH',
	steps: 'source' as const,
};

function renderState(
	state: SupervisorState,
	patch: Partial<Parameters<typeof RecoveryTools>[0]> = {},
) {
	return renderToStaticMarkup(
		createElement(RecoveryTools, {
			state,
			onRetry: unused,
			onDiagnostics() {},
			diagnosticsBusy: false,
			diagnosticsMessage: '',
			onNew() {},
			onChooseFolder() {},
			...patch,
		}),
	);
}

test('a declined trust prompt is a neutral not trusted state with its next steps (ACP-20)', t => {
	const html = renderState({
		...supervisor('untrusted'),
		reason: 'Directory ~/tide is not trusted.',
	});
	t.regex(html, /<p role="status"[^>]*>.*not trusted<\/p>/);
	t.true(html.includes('Directory ~/tide is not trusted.'));
	t.true(html.includes('>review trust again</button>'));
	t.true(html.includes('>choose another folder</button>'));
	for (const failure of [
		'role="alert"',
		'nc-failure-notice',
		'✕',
		'Nanocoder is not ready',
		'retry Nanocoder',
		'start a new thread',
		'review diagnostics',
	])
		t.false(html.includes(failure), failure);
});

test('a project that cannot start without a runtime offers the setup step, not a retry (CHAT-15)', t => {
	for (const status of ['failed', 'stopped', 'unsupported'] as const) {
		const html = renderState(supervisor(status), {setup, onSetup() {}});
		t.regex(html, /<p role="status"[^>]*>.*Nanocoder is not set up<\/p>/);
		t.true(html.includes(setup.reason));
		t.true(html.includes('>set up Nanocoder</button>'));
		for (const failure of [
			'role="alert"',
			'retry Nanocoder',
			'start a new thread',
			'Nanocoder is not ready',
		])
			t.false(html.includes(failure), `${status}: ${failure}`);
	}
	t.false(
		renderState(supervisor('ready'), {setup, onSetup() {}}).includes(
			'set up Nanocoder',
		),
	);
});

test('a declined folder shows its trust card even while a setup step is pending (ACP-20)', t => {
	const html = renderState(
		{...supervisor('untrusted'), reason: 'Directory ~/tide is not trusted.'},
		{setup, onSetup() {}},
	);
	t.true(html.includes('aria-label="project trust"'));
	t.true(html.includes('>review trust again</button>'));
	t.false(html.includes('Nanocoder is not set up'));
});

test('a project that resolved a runtime, or a refusal installing cannot fix, keeps its own recovery', t => {
	const resolved = {
		...supervisor('failed'),
		runtime: {
			nodePath: '/opt/node/bin/node',
			nodeVersion: 'v22.1.0',
			cliPath: '/opt/nanocoder/dist/cli.js',
			version: '1.32.0',
			source: 'path' as const,
		},
	};
	const started = renderState(resolved, {setup, onSetup() {}});
	t.true(started.includes('retry Nanocoder'));
	t.false(started.includes('Nanocoder is not set up'));
	const refused = renderState(supervisor('failed'), {
		setup: {
			label: 'review runtime',
			reason: 'The project root is unavailable',
			steps: null,
		},
		onSetup() {},
	});
	t.true(refused.includes('retry Nanocoder'));
	t.false(refused.includes('Nanocoder is not set up'));
});

test('the composer names the step that unblocks sending (ACP-20, CHAT-15)', t => {
	t.is(
		blockedSendReason(supervisor('untrusted'), setup, false),
		'review folder trust before sending',
	);
	t.is(
		blockedSendReason(supervisor('failed'), setup, false),
		'set up Nanocoder before sending',
	);
	t.is(
		blockedSendReason(supervisor('failed'), null, false),
		'retry this thread before sending',
	);
	t.is(
		blockedSendReason(supervisor('stopped'), setup, true),
		'Nanocoder is disconnected.',
	);
	t.is(blockedSendReason(null, null, false), 'Connecting to Nanocoder…');
});

test('DEC-62 standalone recovery and trust notices never disclose the internal standalone directory', t => {
	const hiddenRoot = '/tmp/user-data/profile/standalone';
	t.is(
		sanitiseStandaloneReason(
			`Directory ${hiddenRoot} is not trusted.`,
			true,
			hiddenRoot,
		),
		'The standalone workspace is not trusted.',
	);
	t.is(
		sanitiseStandaloneReason(
			`Directory ${hiddenRoot} changed since you trusted it.`,
			true,
			hiddenRoot,
		),
		'The standalone workspace changed since you trusted it.',
	);
	t.is(
		sanitiseStandaloneReason(
			'Directory ~/profile/standalone needs re-approval after the upgrade.',
			true,
		),
		'The standalone workspace needs re-approval after the upgrade.',
	);
	t.is(
		sanitiseStandaloneReason(
			`Directory ${hiddenRoot} is not trusted.`,
			false,
			hiddenRoot,
		),
		`Directory ${hiddenRoot} is not trusted.`,
	);

	const untrustedHtml = renderState(
		{
			...supervisor('untrusted'),
			reason: `Directory ${hiddenRoot} is not trusted.`,
		},
		{standalone: true, standaloneRoot: hiddenRoot},
	);
	t.true(untrustedHtml.includes('standalone workspace not trusted'));
	t.true(untrustedHtml.includes('The standalone workspace is not trusted.'));
	t.true(untrustedHtml.includes('>open a project folder</button>'));
	t.false(untrustedHtml.includes(hiddenRoot));

	const failedHtml = renderState(
		{
			...supervisor('failed'),
			reason: `Could not launch in ${hiddenRoot}`,
		},
		{
			standalone: true,
			standaloneRoot: hiddenRoot,
			turnFailure: `Failed inside ${hiddenRoot}`,
		},
	);
	t.false(failedHtml.includes(hiddenRoot));
	t.true(failedHtml.includes('the standalone workspace'));
});
