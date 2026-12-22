import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'ava';
import {
	type ConnectOptions,
	connectNanocoder,
	describeExit,
	type NanocoderConnection,
	NanocoderFailure,
	nanocoderMessage,
	type SessionMcpServers,
} from '@/main/nanocoder/acp-client';
import {
	fakeEvents,
	fakeProject,
	fakeRuntime,
	removeFakeProjects,
} from '@/main/nanocoder/fixtures/fake-project';
import {launchNanocoder} from '@/main/nanocoder/launch';

function connect(root: string, options: Partial<ConnectOptions> = {}) {
	return connectNanocoder({
		runtime: fakeRuntime,
		root,
		clientInfo: {name: 'nanocoder-desktop', version: '0.0.0-test'},
		...options,
	});
}

async function rejection(promise: Promise<unknown>) {
	const error = await promise.then(
		() => undefined,
		(error: unknown) => error,
	);
	if (!(error instanceof NanocoderFailure)) {
		throw new Error(`Expected a NanocoderFailure, got ${String(error)}`);
	}
	return error;
}

const failure = (root: string, options?: Partial<ConnectOptions>) =>
	rejection(connect(root, options));

test.after.always(removeFakeProjects);

async function waitForFakeMethod(
	connection: NanocoderConnection,
	method: string,
	count = 1,
) {
	const {stderr} = connection;
	const write = stderr.write;
	try {
		await new Promise<void>(resolve => {
			const check = () => {
				const seen = fakeEvents(stderr.lines()).filter(
					event => event.method === method,
				).length;
				if (seen >= count) resolve();
			};
			stderr.write = chunk => {
				write.call(stderr, chunk);
				check();
			};
			check();
		});
	} finally {
		stderr.write = write;
	}
}

test('redacts secrets in the message', async t => {
	const error = await failure(fakeProject('leak'));
	t.is(error.message, 'ACP initialization failed: Authorization: [redacted]');
	t.is(error.trust, undefined);
});

test('never sends a mode Nanocoder does not offer', async t => {
	const connection = await connect(fakeProject('no-normal'));
	const error = await rejection(connection.newSession('normal'));
	await connection.close();
	t.is(error.code, 'UNSUPPORTED');
	t.is(error.message, 'Nanocoder does not offer the normal mode');
	const methods = fakeEvents(connection.stderr.lines()).map(e => e.method);
	t.false(methods.includes('session/set_mode'));
	t.true(methods.includes('session/close'));
});

test('closes the session when its mode cannot be set', async t => {
	const connection = await connect(fakeProject('mode-fails'));
	const error = await rejection(connection.newSession('normal'));
	await connection.close();
	t.is(error.message, 'Nanocoder did not set the normal mode');
	const methods = fakeEvents(connection.stderr.lines()).map(e => e.method);
	t.true(methods.includes('session/close'));
});

test('ACP-15 a fatal frame after startup retires even a process ignoring termination', async t => {
	let writeGarbage!: () => void;
	const connection = await connect(fakeProject('ignore-shutdown'), {
		shutdownGraceMs: 30,
		launch: (...args) => {
			const child = launchNanocoder(...args);
			writeGarbage = () => child.stdout.push(Buffer.from('invalid frame\n'));
			return child;
		},
	});
	t.teardown(() => connection.close());
	writeGarbage();
	const deadline = AbortSignal.timeout(2000);
	const result = await Promise.race([
		connection.exited,
		new Promise<null>(resolve =>
			deadline.addEventListener('abort', () => resolve(null)),
		),
	]);
	t.truthy(result, 'the child should exit without an explicit close');
	if (process.platform !== 'win32') t.is(result?.signal, 'SIGKILL');
});

test('describes how Nanocoder stopped', t => {
	t.is(
		describeExit({code: null, signal: 'SIGKILL'}),
		'Nanocoder could not start (signal SIGKILL)',
	);
	t.is(
		describeExit({code: 2, signal: null}),
		'Nanocoder could not start (exit code 2)',
	);
	t.is(describeExit({code: null, signal: null}), 'Nanocoder could not start');
});

test("picks Nanocoder's own line out of other stderr output", t => {
	t.is(
		nanocoderMessage([
			'(node:1) Warning: something',
			'[nanocoder] first',
			'[nanocoder] second',
			'    at main (cli.js:1:1)',
		]),
		'second',
	);
	t.is(nanocoderMessage(['plain output']), undefined);
});

test('never restores yolo on resume', async t => {
	const connection = await connect(fakeProject());
	const {session} = await connection.resumeSession('fake-session', 'yolo');
	await connection.close();
	t.is(session.mode, 'normal');
	t.like(
		fakeEvents(connection.stderr.lines()).find(
			e => e.method === 'session/set_mode',
		)?.params,
		{modeId: 'normal'},
	);
});

test('ACP-11 SEC-20 the agent reads a linked project file through the checked handler and is refused outside the project', async t => {
	const root = fakeProject('files');
	writeFileSync(path.join(root, 'notes.txt'), 'project notes\n');
	const outside = fakeProject();
	writeFileSync(path.join(outside, 'secret.txt'), 'top secret');
	const said: string[] = [];
	const connection = await connect(root, {
		onUpdate: update => {
			if (
				update.sessionUpdate === 'agent_message_chunk' &&
				update.content.type === 'text'
			)
				said.push(update.content.text);
		},
	});
	const session = await connection.newSession('normal');
	await connection.prompt(session.id, 'read these', [
		{
			type: 'resource_link',
			uri: pathToFileURL(path.join(root, 'notes.txt')).href,
			name: 'notes.txt',
		},
		{
			type: 'resource_link',
			uri: pathToFileURL(path.join(outside, 'secret.txt')).href,
			name: 'secret.txt',
		},
		{type: 'text', text: 'a quoted review comment'},
	]);
	await connection.close();
	const text = said.join('');
	t.regex(text, /read notes\.txt: project notes/);
	t.regex(
		text,
		/read refused for secret\.txt: That path leaves the project folder/,
	);
	t.false(text.includes('top secret'));
	t.regex(text, /comment received: a quoted review comment/);
	const advertised = fakeEvents(connection.stderr.lines()).find(
		event => event.method === 'initialize',
	);
	t.deepEqual(
		(advertised?.params as {clientCapabilities: unknown}).clientCapabilities,
		{fs: {readTextFile: true, writeTextFile: false}, terminal: false},
	);
});

function mcpProject(mode?: string): string {
	const root = fakeProject(mode);
	writeFileSync(path.join(root, '.fake-mcp-http'), '');
	return root;
}

function fakeServers(options: {ready?: boolean} = {}) {
	let issued = 0;
	const live = new Set<string>();
	const released: string[] = [];
	const bound: Array<[string, string]> = [];
	const servers: SessionMcpServers = {
		ready: () => options.ready ?? true,
		lease: () => {
			if (options.ready === false) return undefined;
			const secret = `secret-${++issued}`;
			live.add(secret);
			return {
				server: {
					type: 'http',
					name: 'nanocoder-desktop-browser',
					url: 'http://127.0.0.1:1/mcp',
					headers: [{name: 'Authorization', value: `Bearer ${secret}`}],
				},
				bind: sessionId => {
					bound.push([secret, sessionId]);
				},
				release: () => {
					if (live.delete(secret)) released.push(secret);
				},
			};
		},
	};
	return {servers, live, released, bound, issued: () => issued};
}

const sentServers = (connection: NanocoderConnection, method: string) =>
	fakeEvents(connection.stderr.lines())
		.filter(event => event.method === method)
		.map(event => (event.params as {mcpServers?: unknown}).mcpServers);

test('ACP-22 passes a fresh browser server on session/new, keeps its secret out of diagnostics and revokes it when the session closes', async t => {
	const fake = fakeServers();
	const connection = await connect(mcpProject(), {mcpServers: fake.servers});
	t.true(connection.browserServer);
	await connection.newSession('normal');
	t.deepEqual([...fake.live], ['secret-1']);
	t.deepEqual(fake.bound, [['secret-1', 'fake-session']]);
	await connection.close();
	// The fake echoes each request to stderr; the ring redacts the secret and the address.
	t.deepEqual(sentServers(connection, 'session/new'), [
		[
			{
				type: 'http',
				name: 'nanocoder-desktop-browser',
				url: 'http://[redacted]/mcp',
				headers: [{name: 'Authorization', value: 'Bearer [redacted]'}],
			},
		],
	]);
	t.false(connection.stderr.lines().join('\n').includes('secret-1'));
	t.deepEqual(fake.released, ['secret-1']);
});

test('ACP-22 passes a fresh browser server on session/resume and revokes the one it replaces', async t => {
	const fake = fakeServers();
	const connection = await connect(mcpProject(), {mcpServers: fake.servers});
	t.teardown(() => connection.close());
	await connection.resumeSession('fake-session', 'normal');
	await connection.resumeSession('fake-session', 'normal');
	t.deepEqual(
		sentServers(connection, 'session/resume').map(servers =>
			(servers as Array<{name: unknown}>).map(server => server.name),
		),
		[['nanocoder-desktop-browser'], ['nanocoder-desktop-browser']],
	);
	t.is(fake.issued(), 2);
	t.deepEqual(fake.released, ['secret-1']);
	t.deepEqual([...fake.live], ['secret-2']);
});

test('ACP-22 passes no server, and issues no secret, when Nanocoder does not report HTTP MCP servers', async t => {
	const fake = fakeServers();
	const connection = await connect(fakeProject(), {mcpServers: fake.servers});
	await connection.newSession('normal');
	await connection.close();
	t.false(connection.browserServer);
	t.deepEqual(sentServers(connection, 'session/new'), [[]]);
	t.is(fake.issued(), 0);
});

test('ACP-22 passes no server to a Nanocoder older than 1.32.0, even when it reports HTTP', async t => {
	const fake = fakeServers();
	const connection = await connect(mcpProject('version-1.31'), {
		mcpServers: fake.servers,
	});
	await connection.newSession('normal');
	await connection.close();
	t.false(connection.browserServer);
	t.deepEqual(sentServers(connection, 'session/new'), [[]]);
	t.is(fake.issued(), 0);
});

test('ACP-22 passes no server while the desktop server is not running (BRW-17)', async t => {
	const fake = fakeServers({ready: false});
	const connection = await connect(mcpProject(), {mcpServers: fake.servers});
	await connection.newSession('normal');
	await connection.close();
	t.false(connection.browserServer);
	t.deepEqual(sentServers(connection, 'session/new'), [[]]);
});

test('ACP-22 revokes the secret when the session cannot start or its mode cannot be set', async t => {
	for (const mode of ['no-session', 'mode-fails']) {
		const fake = fakeServers();
		const connection = await connect(mcpProject(mode), {
			mcpServers: fake.servers,
		});
		await rejection(connection.newSession('normal'));
		t.deepEqual(fake.released, ['secret-1'], mode);
		t.deepEqual([...fake.live], [], mode);
		await connection.close();
	}
});

test('ACP-22 revokes the secret when a resume fails', async t => {
	const fake = fakeServers();
	const connection = await connect(mcpProject(), {mcpServers: fake.servers});
	t.teardown(() => connection.close());
	await rejection(connection.resumeSession('gone-session', 'normal'));
	t.is(fake.issued(), 1);
	t.deepEqual([...fake.live], []);
});

test('ACP-22 revokes the secret when the session is deleted', async t => {
	const fake = fakeServers();
	const connection = await connect(mcpProject(), {mcpServers: fake.servers});
	t.teardown(() => connection.close());
	const session = await connection.newSession('normal');
	await connection.deleteSession(session.id);
	t.deepEqual([...fake.live], []);
});

test('ACP-22 revokes every secret when Nanocoder exits on its own', async t => {
	const fake = fakeServers();
	const connection = await connect(mcpProject('multiple-sessions'), {
		mcpServers: fake.servers,
	});
	await connection.newSession('normal');
	await connection.newSession('normal');
	t.is(fake.live.size, 2);
	const child = fakeEvents(connection.stderr.lines()).find(e => e.started);
	process.kill(child?.pid as number);
	await connection.exited;
	t.deepEqual([...fake.live], []);
	await connection.close();
});

const sentMeta = (connection: NanocoderConnection, method: string) =>
	fakeEvents(connection.stderr.lines())
		.filter(event => event.method === method)
		.map(event => (event.params as {_meta?: unknown})._meta);

test("BRW-18 turns Nanocoder's own browser off on new and resumed sessions, read again for each session (DEC-48)", async t => {
	let tools: string[] = ['browser'];
	const connection = await connect(fakeProject(), {
		disabledTools: () => tools,
	});
	t.teardown(() => connection.close());
	await connection.newSession('normal');
	await connection.resumeSession('fake-session', 'normal');
	tools = [];
	await connection.newSession('normal');
	await connection.resumeSession('fake-session', 'normal');
	t.deepEqual(sentMeta(connection, 'session/new'), [
		{'nanocoder/disabledTools': ['browser']},
		undefined,
	]);
	t.deepEqual(sentMeta(connection, 'session/resume'), [
		{'nanocoder/disabledTools': ['browser']},
		undefined,
	]);
});

test('BRW-18 a session whose browser Nanocoder does not confirm off is refused and closed, before its mode is set (DEC-48)', async t => {
	t.timeout(10_000);
	const connection = await connect(fakeProject('no-disabled-echo'), {
		disabledTools: () => ['browser'],
	});
	t.teardown(() => connection.close());
	for (const start of [
		() => connection.newSession('normal'),
		() => connection.resumeSession('fake-session', 'normal'),
	]) {
		const error = await rejection(start());
		t.is(error.code, 'UNSUPPORTED');
		t.is(
			error.message,
			"Nanocoder did not confirm that its own browser tool is off for this session. Update Nanocoder, or allow Nanocoder's browser in the browser tab.",
		);
	}
	await waitForFakeMethod(connection, 'session/close', 2);
	const methods = fakeEvents(connection.stderr.lines()).map(e => e.method);
	t.false(methods.includes('session/set_mode'));
	t.is(methods.filter(method => method === 'session/close').length, 2);
	await rejection(connection.prompt('fake-session', 'hello'));
});

test("BRW-18 with Nanocoder's browser allowed, a Nanocoder that echoes nothing still opens sessions", async t => {
	const connection = await connect(fakeProject('no-disabled-echo'), {
		disabledTools: () => [],
	});
	t.teardown(() => connection.close());
	t.deepEqual(await connection.newSession('normal'), {
		id: 'fake-session',
		mode: 'normal',
	});
});

test('BRW-16 the live mode of a session is what Nanocoder last confirmed, and unknown sessions have none', async t => {
	const connection = await connect(fakeProject());
	t.teardown(() => connection.close());
	const session = await connection.newSession('normal');
	t.is(connection.sessionMode?.(session.id), 'normal');
	await connection.setMode(session.id, 'plan');
	await waitForFakeMethod(connection, 'session/set_mode');
	await new Promise(resolve => setImmediate(resolve));
	t.is(connection.sessionMode?.(session.id), 'plan');
	t.is(connection.sessionMode?.('other'), undefined);
});

test('BRW-18 a Nanocoder before 1.32.0 is sent no switch and is not refused, and the connection says so (DEC-48)', async t => {
	const connection = await connect(fakeProject('version-1.31'), {
		disabledTools: () => ['browser'],
	});
	t.teardown(() => connection.close());
	t.false(connection.browserSwitch);
	await connection.newSession('normal');
	t.deepEqual(sentMeta(connection, 'session/new'), [undefined]);
	const current = await connect(fakeProject(), {
		disabledTools: () => ['browser'],
	});
	t.teardown(() => current.close());
	t.true(current.browserSwitch);
});

test('DEC-51 reports a failed model list as unavailable, not as an empty one', async t => {
	const connection = await connect(fakeProject('start-models'));
	t.teardown(() => connection.close());
	const error = await rejection(
		connection.listModels?.('broken') ?? Promise.resolve(),
	);
	t.is(error.code, 'AGENT_UNAVAILABLE');
});
