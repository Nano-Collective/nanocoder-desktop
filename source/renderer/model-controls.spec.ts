import test from 'ava';
import {
	modelControls,
	needsProviderSetup,
	needsTerminalProviderGuidance,
} from '@/renderer/model-controls';
import type {
	ProjectConfigSelect,
	ProjectControls,
	SupervisorState,
} from '@/shared/ipc';

const select = (
	id: ProjectConfigSelect['id'],
	values: string[],
	current = values[0],
): ProjectConfigSelect => ({
	id,
	name: id,
	currentValue: current,
	options: values.map(value => ({
		name: value[0].toUpperCase() + value.slice(1),
		value,
	})),
});

test('orders provider, model and effort whatever order Nanocoder sends (CHAT-10)', t => {
	const controls = modelControls([
		select('reasoning_effort', ['default', 'high']),
		select('model', ['gpt-6-luna']),
		select('provider', ['chatgpt', 'local']),
	]);
	t.deepEqual(
		controls.map(control => control.id),
		['provider', 'model', 'reasoning_effort'],
	);
	t.deepEqual(
		controls.map(control => control.heading),
		['Provider', 'Model', 'Reasoning effort'],
	);
});

test('a single provider keeps the provider picker available for setup (CHAT-10)', t => {
	const controls = modelControls([
		select('provider', ['chatgpt']),
		select('model', ['gpt-6-luna', 'gpt-6-sol']),
	]);
	t.deepEqual(
		controls.map(control => control.id),
		['provider', 'model'],
	);
});

test('effort names its level on the trigger and describes each level (CHAT-10)', t => {
	const [effort] = modelControls([
		select('reasoning_effort', ['default', 'low', 'medium', 'high'], 'high'),
	]);
	t.is(effort.name, 'reasoning effort');
	t.is(effort.value, 'high');
	t.is(effort.valueLabel, 'high effort');
	t.deepEqual(
		effort.options.map(option => [option.label, option.description]),
		[
			['Default', 'the provider decides'],
			['Low', 'quicker, lighter reasoning'],
			['Medium', 'balanced speed and depth'],
			['High', 'deeper, slower reasoning'],
		],
	);
});

test('an effort level Nanocoder adds later is offered without a description (CHAT-10)', t => {
	const [effort] = modelControls([
		select('reasoning_effort', ['low', 'max'], 'max'),
	]);
	t.is(effort.valueLabel, 'max effort');
	t.is(effort.options[1].description, undefined);
});

test('model and provider keep their own labels and no trigger override (CHAT-10)', t => {
	const [model] = modelControls([select('model', ['gpt-6-luna'])]);
	t.is(model.name, 'model');
	t.is(model.valueLabel, undefined);
	t.is(model.options[0].description, undefined);
});

test('only a first session with no provider yet needs provider setup (DEC-51)', t => {
	const bare: ProjectControls = {
		projectId: 'p1',
		providerSetup: true,
		revision: '',
		configOptions: [],
		modelGate: {enabled: false, reason: 'Add a provider to send a message.'},
		modelScope: 'thread',
		threadId: 't1',
	};
	t.true(needsProviderSetup(bare));
	t.false(needsProviderSetup(null));
	t.false(needsProviderSetup(undefined));
	t.false(needsProviderSetup({...bare, providerSetup: undefined}));
	t.false(needsProviderSetup({...bare, revision: 'r1'}));
	t.false(
		needsProviderSetup({
			...bare,
			configOptions: [select('provider', ['ollama'])],
		}),
	);
});

test('terminal provider guidance shows only for ready runtimes without pre-session model or provider APIs', t => {
	const enabled = {enabled: true, reason: null};
	const disabled = {enabled: false, reason: 'unsupported'};
	const bundledAgent = {
		root: '/fixture',
		protocolVersion: 1,
		name: 'nanocoder',
		version: '1.32.0',
		capabilities: {
			loadSession: true,
			sessions: {close: true, delete: true, list: true, resume: true},
			prompt: {image: false, audio: false, embeddedContext: false},
			mcp: {http: true, sse: false},
			perSessionModel: true,
		},
	};
	const bundledGates = {
		projectId: 'p1',
		versionPolicy: {
			status: 'supported' as const,
			version: '1.32.0',
			reason: null,
		},
		features: {
			resume: enabled,
			close: enabled,
			delete: enabled,
			list: enabled,
			rename: enabled,
			pinSession: enabled,
			timeline: enabled,
			agentChanges: enabled,
			browserControl: enabled,
			nanocoderBrowserOff: enabled,
			startModels: disabled,
			subagentTree: disabled,
		},
	};
	const readyBundled: SupervisorState = {
		projectId: 'p1',
		status: 'ready',
		reason: null,
		runtime: null,
		agent: bundledAgent,
		gates: bundledGates,
		activeThreadId: null,
		exit: null,
		restart: {attempt: 0, limit: 3, nextDelayMs: null, exhausted: false},
	};
	t.true(needsTerminalProviderGuidance(readyBundled, null));
	t.false(needsTerminalProviderGuidance(null, null));
	t.false(
		needsTerminalProviderGuidance({...readyBundled, status: 'starting'}, null),
	);
	t.false(
		needsTerminalProviderGuidance(
			{
				...readyBundled,
				gates: {
					...bundledGates,
					features: {...bundledGates.features, startModels: enabled},
				},
			},
			null,
		),
	);
	t.false(
		needsTerminalProviderGuidance(
			{
				...readyBundled,
				agent: {
					...bundledAgent,
					capabilities: {...bundledAgent.capabilities, providerSetup: true},
				},
			},
			null,
		),
	);
	t.false(
		needsTerminalProviderGuidance(
			{
				...readyBundled,
				agent: {
					...bundledAgent,
					capabilities: {...bundledAgent.capabilities, addProvider: true},
				},
			},
			null,
		),
	);
	t.false(
		needsTerminalProviderGuidance(readyBundled, {
			projectId: 'p1',
			revision: 'r1',
			configOptions: [select('provider', ['openai'])],
			modelGate: enabled,
			modelScope: 'thread',
			threadId: 't1',
		}),
	);
});
