import test from 'ava';
import {
	boundTerminalOutput,
	TerminalController,
} from '@/renderer/terminal-controller';
import type {
	TerminalApi,
	TerminalEvent,
	TerminalSnapshot,
} from '@/shared/terminal';

function snapshot(projectId = 'one', sequence = 1): TerminalSnapshot {
	return {
		projectId,
		sequence,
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
}
function fixture(overrides: Partial<TerminalApi> = {}) {
	const calls: string[] = [];
	let listener!: (event: TerminalEvent) => void;
	const request = async ({projectId}: {projectId: string}) => ({
		ok: true as const,
		value: snapshot(projectId, 2),
	});
	const bridge: TerminalApi = {
		get: request,
		start: async request => {
			calls.push('start');
			return {
				ok: true,
				value: {...snapshot(request.projectId, 2), status: 'running'},
			};
		},
		stop: request,
		restart: request,
		clear: request,
		write: async request => {
			calls.push(`write:${request.projectId}:${request.data}`);
			return {ok: true, value: null};
		},
		resize: async request => {
			calls.push(`resize:${request.cols}:${request.rows}`);
			return {ok: true, value: null};
		},
		onEvent: receive => {
			listener = receive;
			return () => calls.push('unsubscribe');
		},
		...overrides,
	};
	const model = new TerminalController(bridge);
	return {model, calls, emit: (event: TerminalEvent) => listener(event)};
}

test('terminal renderer output bounds lines, large chunks and Unicode', t => {
	t.is(boundTerminalOutput('line\n'.repeat(10_100)).split('\n').length, 10_000);
	const bounded = boundTerminalOutput(`😀${'x'.repeat(1_048_575)}`);
	t.true(bounded.length <= 1_048_576);
	t.false(/^[\uDC00-\uDFFF]/u.test(bounded));
});

test('TERM-01 the shell starts at the measured panel width', async t => {
	const {model, calls} = fixture();
	await model.select('one');
	await model.resize(52, 38);
	await model.action('start');
	t.deepEqual(calls, ['resize:52:38', 'start']);
});
