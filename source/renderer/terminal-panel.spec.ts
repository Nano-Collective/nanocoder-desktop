import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {TerminalPanel} from '@/renderer/terminal-panel';
import {leavesTerminal} from '@/renderer/terminal-view';
import type {TerminalSnapshot} from '@/shared/terminal';

const snapshot: TerminalSnapshot = {
	projectId: 'one',
	sequence: 1,
	status: 'stopped',
	shell: null,
	cols: 80,
	rows: 24,
	output: '',
	truncated: false,
	exitCode: null,
	reason: null,
	agentCommand: null,
};
const render = (
	state: TerminalSnapshot | null = snapshot,
	disabledReason: string | null = null,
) =>
	renderToStaticMarkup(
		createElement(TerminalPanel, {
			snapshot: state,
			loading: false,
			pending: false,
			error: null,
			disabledReason,
			projectName: 'fixture',
			onAction: async () => true,
			onData() {},
			onResize() {},

			onOpenUrl() {},
		}),
	);

test('terminal escape chord is exact and does not consume normal tab or shell escape', t => {
	const event = {
		key: 'Tab',
		ctrlKey: true,
		shiftKey: true,
		altKey: false,
		metaKey: false,
	};
	t.true(leavesTerminal(event));
	t.false(leavesTerminal({...event, key: 'Escape'}));
	t.false(leavesTerminal({...event, ctrlKey: false}));
	t.false(leavesTerminal({...event, shiftKey: false}));
	t.false(leavesTerminal({...event, metaKey: true}));
	t.false(leavesTerminal({...event, altKey: true}));
});

test('TERM-14 connection preview is available only for an idle trusted terminal', t => {
	const html = render();
	t.true(html.includes('Remote shell'));
	t.regex(
		html,
		/role="combobox"[^>]*aria-label="Connection"[^>]*data-value="ssh"/u,
	);
	t.true(html.includes('>Docker<'));
	t.false(render(snapshot, 'Trust first').includes('Remote shell'));
	t.false(render({...snapshot, status: 'running'}).includes('Remote shell'));
});
