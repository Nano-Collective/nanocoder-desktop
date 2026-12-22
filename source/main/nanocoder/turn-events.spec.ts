import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import type {SessionUpdate} from '@agentclientprotocol/sdk';
import test from 'ava';
import {toTurnEvent} from '@/main/nanocoder/turn-events';

const updates: {update: SessionUpdate; expected: unknown}[] = [
	{
		update: {
			sessionUpdate: 'plan',
			entries: [{content: 'test first', priority: 'high', status: 'pending'}],
		},
		expected: {
			type: 'plan',
			id: null,
			content: {
				kind: 'items',
				entries: [{content: 'test first', priority: 'high', status: 'pending'}],
			},
		},
	},
	{
		update: {
			sessionUpdate: 'plan_update',
			plan: {type: 'markdown', planId: 'p', content: '# plan'},
		},
		expected: {
			type: 'plan',
			id: 'p',
			content: {kind: 'markdown', text: '# plan'},
		},
	},
	{
		update: {
			sessionUpdate: 'plan_update',
			plan: {type: 'file', planId: 'p', uri: 'file:///fixture/plan.md'},
		},
		expected: {
			type: 'plan',
			id: 'p',
			content: {kind: 'file', uri: 'file:///fixture/plan.md'},
		},
	},
	{
		update: {sessionUpdate: 'plan_removed', planId: 'p'},
		expected: {type: 'plan', id: 'p', content: null},
	},
	{
		update: {sessionUpdate: 'current_mode_update', currentModeId: 'plan'},
		expected: {type: 'mode', id: 'plan'},
	},
	{
		update: {
			sessionUpdate: 'config_option_update',
			configOptions: [
				{id: 'thinking', name: 'thinking', type: 'boolean', currentValue: true},
			],
		},
		expected: {
			type: 'config',
			options: [{id: 'thinking', name: 'thinking', value: true}],
		},
	},
	{
		update: {
			sessionUpdate: 'session_info_update',
			title: 'owned by thread service',
			updatedAt: '2026-10-27T12:00:00Z',
		},
		expected: undefined,
	},
	{
		update: {
			sessionUpdate: 'usage_update',
			used: 12,
			size: 100,
			cost: {amount: 0.5, currency: 'USD'},
		},
		expected: {
			type: 'context',
			used: 12,
			size: 100,
			cost: {amount: 0.5, currency: 'USD'},
		},
	},
	{
		update: {
			sessionUpdate: 'notice',
			severity: 'warning',
			title: 'fixture warning',
			description: 'plain detail',
		},
		expected: {
			type: 'notice',
			severity: 'warning',
			title: 'fixture warning',
			description: 'plain detail',
		},
	},
	{
		update: {
			sessionUpdate: 'compaction_update',
			compactionId: 'c',
			status: 'completed',
			summary: [{type: 'text', text: 'shorter context'}],
			error: null,
		},
		expected: {
			type: 'compaction',
			id: 'c',
			status: 'completed',
			summary: 'shorter context',
			error: null,
		},
	},
	{
		update: {
			sessionUpdate: 'compaction_summary_chunk',
			compactionId: 'c',
			content: {type: 'text', text: 'next'},
		},
		expected: {type: 'compaction-chunk', id: 'c', text: 'next'},
	},
	{
		update: {
			sessionUpdate: 'subagent_update',
			sessionId: 'child',
			title: 'investigate',
			state: {state: 'running'},
			capabilities: {cancel: {}},
		},
		expected: {
			type: 'subagent',
			id: 'child',
			title: 'investigate',
			state: 'running',
		},
	},
	{
		update: {
			sessionUpdate: 'session_message',
			messageId: 'm',
			senderSessionId: 'child',
			content: [{type: 'text', text: 'message'}],
		},
		expected: {
			type: 'session-message',
			id: 'm',
			sender: 'child',
			text: 'message',
			append: false,
		},
	},
	{
		update: {
			sessionUpdate: 'session_message_chunk',
			messageId: 'm',
			recipientSessionId: 'child',
			content: {type: 'text', text: 'next'},
		},
		expected: {
			type: 'session-message',
			id: 'm',
			recipient: 'child',
			text: 'next',
			append: true,
		},
	},
];

for (const [index, {update, expected}] of updates.entries()) {
	test(`maps SDK update ${index}: ${update.sessionUpdate} (ACP-12 CHAT-05)`, t => {
		t.deepEqual(toTurnEvent(update), expected);
	});
}

test('maps a tool call and its updates', t => {
	t.deepEqual(
		toTurnEvent({
			sessionUpdate: 'tool_call',
			toolCallId: 'c1',
			title: 'execute_bash: ls',
		}),
		{type: 'tool', id: 'c1', title: 'execute_bash: ls', status: 'pending'},
	);
	t.deepEqual(
		toTurnEvent({
			sessionUpdate: 'tool_call',
			toolCallId: 'c1',
			title: 'execute_bash: ls',
			status: 'in_progress',
		}),
		{type: 'tool', id: 'c1', title: 'execute_bash: ls', status: 'in_progress'},
	);
	t.deepEqual(
		toTurnEvent({
			sessionUpdate: 'tool_call_update',
			toolCallId: 'c1',
			status: 'completed',
		}),
		{type: 'tool', id: 'c1', title: undefined, status: 'completed'},
	);
});

test('preserves replay usage duration and outcome on an empty chunk (ACP-12 CHAT-19)', t => {
	t.deepEqual(
		toTurnEvent(
			{
				sessionUpdate: 'agent_message_chunk',
				content: {type: 'text', text: ''},
				_meta: {
					'nanocoder/response-usage': {
						inputTokens: 12,
						outputTokens: 8,
						totalTokens: 20,
						cost: 0.01,
					},
					'nanocoder/durationMs': 42,
					'nanocoder/outcome': 'completed',
					'nanocoder/artifacts': [{kind: 'task', path: '/fixture/task.md'}],
				},
			},
			{history: true},
		),
		{
			type: 'metadata',
			metadata: {
				usage: {inputTokens: 12, outputTokens: 8, totalTokens: 20, cost: 0.01},
				durationMs: 42,
				outcome: 'completed',
				artifacts: [{kind: 'task', path: '/fixture/task.md'}],
			},
		},
	);
});

test('annotates recognised in-project tool locations and keeps every refused class plain (SEC-03)', t => {
	const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'nd-loc-')));
	t.teardown(() => rmSync(base, {recursive: true, force: true}));
	const root = path.join(base, 'project');
	const outside = path.join(base, 'outside');
	mkdirSync(path.join(root, 'src'), {recursive: true});
	mkdirSync(path.join(root, '.git'), {recursive: true});
	mkdirSync(outside, {recursive: true});
	const target = path.join(root, 'src', 'index.ts');
	writeFileSync(target, 'export const ok = 1;\n');
	writeFileSync(path.join(root, '.git', 'config'), '[core]\n');
	writeFileSync(path.join(outside, 'secret.txt'), 'nope\n');
	let hasLinks = true;
	try {
		symlinkSync(target, path.join(root, 'alias.ts'));
		symlinkSync(
			path.join(outside, 'secret.txt'),
			path.join(root, 'escape.txt'),
		);
		symlinkSync(
			path.join(root, '.git', 'config'),
			path.join(root, 'git-link.txt'),
		);
	} catch {
		hasLinks = false;
	}

	const event = toTurnEvent(
		{
			sessionUpdate: 'tool_call_update',
			toolCallId: 't1',
			locations: [
				{path: target, line: 12},
				{path: 'src/index.ts'},
				{path: target, line: 0},
				{path: target, line: -4},
				{path: target, line: 1.5},
				{path: target, line: 99_999_999},
				{path: path.join(outside, 'secret.txt'), line: 1},
				{path: '../outside/secret.txt', line: 1},
				{path: path.join(root, 'src')},
				{path: root},
				{path: ''},
				{path: path.join(root, '.git', 'config')},
				{path: '.git/config'},
				{path: 'src/missing.ts'},
				{path: 'src/index.ts\u0000'},
				{path: 'src/../src/index.ts'},
				...(hasLinks
					? [
							{path: path.join(root, 'alias.ts'), line: 3},
							{path: path.join(root, 'escape.txt'), line: 1},
							{path: path.join(root, 'git-link.txt'), line: 1},
						]
					: []),
			],
		},
		{projectRoot: root},
	);
	t.is(event?.type, 'tool');
	if (event?.type !== 'tool') return;
	const locations = event.details?.locations ?? [];
	t.deepEqual(locations[0].projectFile, {path: 'src/index.ts', line: 12});
	t.deepEqual(locations[1].projectFile, {path: 'src/index.ts'});
	// Invalid lines never attach a line number.
	t.deepEqual(locations[2].projectFile, {path: 'src/index.ts'});
	t.deepEqual(locations[3].projectFile, {path: 'src/index.ts'});
	t.deepEqual(locations[4].projectFile, {path: 'src/index.ts'});
	t.deepEqual(locations[5].projectFile, {path: 'src/index.ts'});
	// Outside-root, traversal, directories, root, .git, missing and malformed stay plain.
	for (let index = 6; index <= 15; index++) {
		t.is(locations[index].projectFile, undefined, `location ${index}`);
	}
	if (hasLinks) {
		t.deepEqual(locations[16].projectFile, {path: 'src/index.ts', line: 3});
		t.is(locations[17].projectFile, undefined);
		t.is(locations[18].projectFile, undefined);
	}

	// Non-regular files (such as FIFOs or devices) stay plain text.
	const nonFile = toTurnEvent(
		{
			sessionUpdate: 'tool_call_update',
			toolCallId: 't2',
			locations: [{path: target, line: 1}],
		},
		{projectRoot: root, locationOptions: {isRegularFile: () => false}},
	);
	t.is(
		nonFile?.type === 'tool'
			? nonFile.details?.locations?.[0].projectFile
			: 'wrong',
		undefined,
	);
});

test('annotates recognised file:// plan URIs inside the project and refuses all other URIs (SEC-03)', t => {
	const base = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-plan-')),
	);
	t.teardown(() => rmSync(base, {recursive: true, force: true}));
	const root = path.join(base, 'project');
	const outside = path.join(base, 'outside');
	mkdirSync(path.join(root, 'docs'), {recursive: true});
	mkdirSync(path.join(root, '.git'), {recursive: true});
	mkdirSync(outside, {recursive: true});
	const planFile = path.join(root, 'docs', 'plan.md');
	writeFileSync(planFile, '# plan\n');
	writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
	writeFileSync(path.join(outside, 'plan.md'), '# outside\n');
	let hasLinks = true;
	try {
		symlinkSync(
			path.join(outside, 'plan.md'),
			path.join(root, 'docs', 'escape.md'),
		);
	} catch {
		hasLinks = false;
	}

	const mapPlan = (uri: string) =>
		toTurnEvent(
			{
				sessionUpdate: 'plan_update',
				plan: {type: 'file', planId: 'p1', uri},
			},
			{projectRoot: root},
		);

	const okUri = pathToFileURL(planFile).href;
	const plain = mapPlan(okUri);
	t.deepEqual(
		plain?.type === 'plan' && plain.content?.kind === 'file'
			? plain.content.projectFile
			: null,
		{path: 'docs/plan.md'},
	);

	const withLine = mapPlan(`${okUri}#L7`);
	t.deepEqual(
		withLine?.type === 'plan' && withLine.content?.kind === 'file'
			? withLine.content.projectFile
			: null,
		{path: 'docs/plan.md', line: 7},
	);

	const localhostUrl = new URL(okUri);
	localhostUrl.hostname = 'localhost';
	const localhostPlan = mapPlan(localhostUrl.href);
	t.deepEqual(
		localhostPlan?.type === 'plan' && localhostPlan.content?.kind === 'file'
			? localhostPlan.content.projectFile
			: null,
		{path: 'docs/plan.md'},
	);

	const refused = [
		'https://example.com/plan.md',
		'http://127.0.0.1:3000/plan.md',
		'javascript:alert(1)',
		'data:text/plain,hello',
		`file:${planFile}`,
		`${okUri.replace('/docs/plan.md', '/docs/../docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs/%2e%2e/docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs\\..\\docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs/%5c../docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs/.\t./docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs/.\n./docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs/.\r./docs/plan.md')}`,
		`${okUri.replace('/docs/plan.md', '/docs%2fplan.md')}`,
		'file://evil.example/share/plan.md',
		'file://user@localhost/plan.md',
		`${okUri}?raw=1`,
		'file:///%ZZ',
		'docs/plan.md',
		pathToFileURL(path.join(outside, 'plan.md')).href,
		pathToFileURL(path.join(root, 'docs')).href,
		pathToFileURL(path.join(root, '.git', 'HEAD')).href,
		pathToFileURL(path.join(root, 'docs', 'missing.md')).href,
		...(hasLinks
			? [pathToFileURL(path.join(root, 'docs', 'escape.md')).href]
			: []),
	];
	// Absolute tool locations with dot segments are refused before normalization.
	const dotAbsolute = toTurnEvent(
		{
			sessionUpdate: 'tool_call',
			toolCallId: 'dot-abs',
			title: 'read',
			locations: [{path: `${root}/docs/../docs/plan.md`, line: 1}],
		},
		{projectRoot: root},
	);
	t.is(
		dotAbsolute?.type === 'tool'
			? dotAbsolute.details?.locations?.[0]?.projectFile
			: 'wrong',
		undefined,
	);
	for (const uri of refused) {
		const mapped = mapPlan(uri);
		t.is(mapped?.type, 'plan', uri);
		if (mapped?.type === 'plan' && mapped.content?.kind === 'file') {
			t.is(mapped.content.projectFile, undefined, uri);
		}
	}
});
