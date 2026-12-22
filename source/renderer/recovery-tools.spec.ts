import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	blockedSendReason,
	RecoveryTools,
	sanitiseStandaloneReason,
} from '@/renderer/recovery-tools';
import type {SupervisorState} from '@/shared/ipc';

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

test('a declined folder shows its trust card even while a setup step is pending (ACP-20)', t => {
	const html = renderState(
		{...supervisor('untrusted'), reason: 'Directory ~/tide is not trusted.'},
		{setup, onSetup() {}},
	);
	t.true(html.includes('aria-label="project trust"'));
	t.true(html.includes('>review trust again</button>'));
	t.false(html.includes('Nanocoder is not set up'));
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
