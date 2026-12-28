import type {RequestPermissionRequest} from '@agentclientprotocol/sdk';
import test from 'ava';
import {
	type BrowserMcpServer,
	type BrowserTool,
	createBrowserMcpServer,
} from '@/main/browser-control/mcp-server';
import {browserStatusTool} from '@/main/browser-control/status-tool';
import {
	connectNanocoder,
	type SessionMcpServers,
} from '@/main/nanocoder/acp-client';
import {
	clientInfo,
	createWorkFolder,
	requireCli,
	runtime,
	setupProject,
} from '@/main/nanocoder/fixtures/real-nanocoder';
import type {
	ChatRequest,
	Reply,
} from '@/main/nanocoder/fixtures/scripted-provider';
import {scheduleTool} from '@/main/nanocoder/schedule-tool';
import {trustDirectory} from '@/main/nanocoder/trust';
import type {BrowserSnapshot} from '@/shared/browser';

const folder = createWorkFolder('nd-browser-server-');
test.before(requireCli);
test.after.always(folder.remove);

const TOOL = 'desktop_browser_status';
const askStatus: Reply = {toolCall: {name: TOOL, arguments: {}}};

const page: BrowserSnapshot = {
	projectId: 'project-a',
	sequence: 1,
	status: 'ready',
	findTarget: null,
	url: 'http://localhost:5173/',
	title: 'Fixture dev server',
	origin: 'http://localhost:5173',
	security: 'local',
	canGoBack: false,
	canGoForward: false,
	blocked: null,
	downloads: [],
	reason: null,
	agent: {paused: false, busy: false, activity: [], sites: []},
};

const toolNames = (request: ChatRequest | undefined): string[] =>
	(request?.tools ?? []).flatMap(tool => {
		const name = (tool as {function?: {name?: unknown}}).function?.name;
		return typeof name === 'string' ? [name] : [];
	});

async function harness(
	name: string,
	script: Reply[],
	tools: BrowserTool[] = [],
) {
	const {root, provider, env} = await setupProject(folder.work, name, script);
	await trustDirectory({runtime, root, env});
	const asked: string[] = [];
	const server = createBrowserMcpServer({
		version: '0.0.0-test',
		tools: [
			...tools,
			browserStatusTool(projectId => {
				asked.push(projectId);
				return projectId === 'project-a' ? page : null;
			}),
		],
	});
	await server.start();
	return {root, provider, env, asked, server};
}

async function connectWith(
	h: Awaited<ReturnType<typeof harness>>,
	mcpServers: SessionMcpServers | undefined,
	permissions: RequestPermissionRequest[] = [],
) {
	return connectNanocoder({
		runtime,
		root: h.root,
		clientInfo,
		env: h.env,
		mcpServers,
		onPermission: async request => {
			permissions.push(request);
			const allow = request.options.find(
				option => option.kind === 'allow_once',
			);
			return allow
				? {outcome: {outcome: 'selected', optionId: allow.optionId}}
				: {outcome: {outcome: 'cancelled'}};
		},
	});
}

async function closeAll(
	h: {provider: {close(): Promise<void>}; server: BrowserMcpServer},
	connection?: {close(): Promise<void>},
) {
	await connection?.close();
	await h.provider.close();
	await h.server.close();
}

test('DEC-58 Nanocoder can propose a schedule in normal and auto-accept; neither mode decides the plan', async t => {
	t.timeout(120_000);
	const name = 'desktop_propose_schedule';
	const proposal = {instructions: 'Report test failures.', repeat: 'weekly'};
	const call = {toolCall: {name, arguments: proposal}};
	const requests: RequestPermissionRequest[] = [];
	const seen: unknown[] = [];
	const h = await harness(
		'schedule',
		[call, {text: 'Done.'}, call, {text: 'Done.'}],
		[
			scheduleTool(async (project, session, question) => {
				seen.push([project, session, question.schedule, requests.length]);
				return seen.length === 1 ? 'schedule' : 'decline';
			}),
		],
	);
	const connection = await connectWith(
		h,
		h.server.forProject('project-a'),
		requests,
	);
	try {
		const first = await connection.newSession('normal');
		await connection.prompt(first.id, 'Can you automate that?');
		t.true(toolNames(h.provider.requests[0]).includes(name));
		t.is(requests.length, 1);
		const second = await connection.newSession('auto-accept');
		await connection.prompt(second.id, 'Schedule this.');
		t.is(requests.length, 1);
		t.deepEqual(seen, [
			['project-a', first.id, proposal, 1],
			['project-a', second.id, proposal, 1],
		]);
		const results = h.provider.requests
			.map(request => request.messages.at(-1))
			.filter(message => message?.role === 'tool')
			.map(message => message?.content);
		t.is(results.length, 2);
		t.regex(String(results[0]), /approved/i);
		t.regex(String(results[1]), /declined/i);
	} finally {
		await closeAll(h, connection);
	}
});

test('a session that presents the wrong secret gets no browser tool, while the session itself still works (DEC-47)', async t => {
	t.timeout(120_000);
	const h = await harness('wrong-secret', [{text: 'still working'}]);
	const sessions = h.server.forProject('project-a');
	const connection = await connectWith(h, {
		ready: () => true,
		lease: () => {
			const lease = sessions.lease();
			if (!lease) return undefined;
			return {
				...lease,
				server: {
					...lease.server,
					headers: [{name: 'Authorization', value: `Bearer ${'A'.repeat(43)}`}],
				},
			};
		},
	});
	try {
		const session = await connection.newSession('auto-accept');
		const result = await connection.prompt(session.id, 'hello');
		t.is(result.stopReason, 'end_turn');
		t.false(toolNames(h.provider.requests[0]).includes(TOOL));
		t.deepEqual(h.asked, []);
	} finally {
		await closeAll(h, connection);
	}
});

test('two desktop sessions in one Nanocoder process each call the tool with their own secret, and revoking one leaves the other working (ACP-22 DEC-47)', async t => {
	t.timeout(120_000);
	const h = await harness('two-sessions', [
		askStatus,
		{text: 'first done'},
		askStatus,
		{text: 'second done'},
		askStatus,
		{text: 'second again'},
	]);
	const sessions = h.server.forProject('project-a');
	const leases: Array<{auth: string; release(): void}> = [];
	const connection = await connectWith(h, {
		ready: () => true,
		lease: () => {
			const lease = sessions.lease();
			if (lease)
				leases.push({
					auth:
						lease.server.headers.find(h => h.name === 'Authorization')?.value ??
						'',
					release: lease.release,
				});
			return lease;
		},
	});
	try {
		const first = await connection.newSession('auto-accept');
		const second = await connection.newSession('auto-accept');
		t.is(leases.length, 2);
		t.not(leases[0].auth, leases[1].auth);
		await connection.prompt(first.id, 'What page is open?');
		await connection.prompt(second.id, 'What page is open?');
		// Title requests sit between the turns, so tool answers are found by content, not position.
		const answers = () =>
			h.provider.requests.flatMap(request => {
				const last = request.messages.at(-1);
				return last?.role === 'tool' && typeof last.content === 'string'
					? [last.content]
					: [];
			});
		t.deepEqual(h.asked, ['project-a', 'project-a']);
		t.is(answers().length, 2);
		t.true(
			answers().every(text => text.includes('URL: http://localhost:5173/')),
		);
		leases[0].release();
		await connection.prompt(second.id, 'And now?');
		t.deepEqual(h.asked, ['project-a', 'project-a', 'project-a']);
		t.is(answers().length, 3);
		t.true(answers()[2]?.includes('URL: http://localhost:5173/'));
	} finally {
		await closeAll(h, connection);
	}
});
