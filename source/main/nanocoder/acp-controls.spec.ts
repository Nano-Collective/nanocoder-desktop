import {readFileSync} from 'node:fs';
import path from 'node:path';
import type {SessionNotification} from '@agentclientprotocol/sdk';
import test from 'ava';
import {
	connectNanocoder,
	type NanocoderConnection,
} from '@/main/nanocoder/acp-client';
import {
	fakeProject,
	removeFakeProjects,
} from '@/main/nanocoder/fixtures/fake-project';

test.after.always(removeFakeProjects);

const requestLogName = '.fake-control-requests';

function connect(
	scenario?: string,
	onUpdate?: (update: SessionNotification['update']) => void,
) {
	const root = fakeProject(scenario);
	return connectNanocoder({
		root,
		env: {
			...process.env,
			FAKE_CONTROL_REQUEST_LOG: path.join(root, requestLogName),
		},
		runtime: {
			nodePath: process.execPath,
			cliPath: path.join(
				import.meta.dirname,
				'fixtures/fake-control-nanocoder.mjs',
			),
		},
		clientInfo: {name: 'fixture', version: '0.0.0'},
		shutdownGraceMs: scenario === 'live-mode-waits' ? 20 : undefined,
		onUpdate,
	});
}

async function countRequests(connection: NanocoderConnection, method: string) {
	// Let the fixture finish reading stdin before checking for duplicate or refused requests.
	await connection.close();
	const log = readFileSync(
		path.join(connection.agent.root, requestLogName),
		'utf8',
	);
	return log.split('\n').filter(received => received === method).length;
}

test('ACP live mode failures leave the session unable to prompt (DEC-31)', async t => {
	const connection = await connect('live-mode-fails');
	t.teardown(() => connection.close());
	const session = await connection.newSession('normal');
	await t.throwsAsync(connection.setMode(session.id, 'plan'));
	await t.throwsAsync(connection.prompt(session.id, 'fixture'));
	t.is(await countRequests(connection, 'session/prompt'), 0);
});

test('ACP live mode changes wait for acknowledgement before admitting any prompt (DEC-31)', async t => {
	let waiting!: () => void;
	const observed = new Promise<void>(resolve => {
		waiting = resolve;
	});
	const connection = await connect('live-mode-waits', () => waiting());
	t.teardown(() => connection.close());
	const session = await connection.newSession('normal');
	const changing = connection
		.setMode(session.id, 'plan')
		.catch(() => undefined);
	await observed;
	await t.throwsAsync(connection.prompt(session.id, 'fixture'));
	await connection.close();
	await changing;
	t.is(await countRequests(connection, 'session/prompt'), 0);
});
