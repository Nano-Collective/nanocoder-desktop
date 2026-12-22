import {randomUUID} from 'node:crypto';
import test from 'ava';
import type {ConnectOptions} from '@/main/nanocoder/acp-client';
import {FakeClock} from '@/main/nanocoder/fixtures/fake-clock';
import {
	fakeProject,
	fakeRuntime,
	removeFakeProjects,
} from '@/main/nanocoder/fixtures/fake-project';
import {connectProject} from '@/main/nanocoder/open-project';
import {ProjectSupervisor} from '@/main/nanocoder/supervisor';
import type {ProjectEvent, ProjectInfo} from '@/shared/ipc';

const project = (mode?: string): ProjectInfo => {
	const root = fakeProject(mode);
	return {
		id: randomUUID(),
		canonicalRoot: root,
		sessionCwd: root,
		displayName: 'fixture',
		trusted: true,
		defaultMode: 'normal',
		availability: 'available',
		scope: 'project',
		createdAt: '',
		lastOpenedAt: '',
	};
};
const runtime = {
	...fakeRuntime,
	version: '9.9.9',
	nodeVersion: process.version,
	source: 'override' as const,
};
const next = (
	supervisor: ProjectSupervisor,
	match: (event: ProjectEvent) => boolean,
) =>
	new Promise<ProjectEvent>(resolve => {
		const off = supervisor.subscribe(event => {
			if (match(event)) {
				off();
				resolve(event);
			}
		});
	});
test.after.always(removeFakeProjects);

test('records exit and schedules a bounded retry without replaying the failed prompt', async t => {
	const clock = new FakeClock();
	const supervisor = new ProjectSupervisor({
		clock,
		resolveRuntime: async () => ({ok: true, runtime}),
		clientInfo: {name: 'test', version: '0'},
		confirmTrust: async () => false,
	});
	t.teardown(() => supervisor.close());
	const chosen = project('die-in-turn');
	await supervisor.ensureProcess(chosen);
	await supervisor.getConnection(chosen.id).newSession('normal');
	const failed = next(
		supervisor,
		event => event.type === 'supervisor' && event.state.status === 'failed',
	);
	await t.throwsAsync(
		supervisor.prompt(chosen.id, 'fake-session', 'synthetic'),
	);
	await failed;
	const state = supervisor.getState(chosen.id);
	t.is(state.exit?.code, 3);
	t.is(state.restart.attempt, 1);
	t.is(state.restart.limit, 3);
	t.is(state.restart.nextAttemptAt, new Date(clock.now() + 1000).toISOString());
	clock.advance(999);
	t.is(supervisor.getState(chosen.id).status, 'failed');
	const ready = next(
		supervisor,
		event => event.type === 'supervisor' && event.state.status === 'ready',
	);
	clock.advance(1);
	await ready;
	t.is(supervisor.getState(chosen.id).restart.attempt, 1);
});

test('crash-loop budget survives ready starts and explicit retry resets it', async t => {
	const clock = new FakeClock();
	let launches = 0;
	const supervisor = new ProjectSupervisor({
		clock,
		resolveRuntime: async () => {
			launches++;
			return {ok: true, runtime};
		},
		clientInfo: {name: 'test', version: '0'},
		confirmTrust: async () => false,
	});
	t.teardown(() => supervisor.close());
	const chosen = project('die-in-turn');
	await supervisor.ensureProcess(chosen);
	for (let attempt = 1; attempt <= 4; attempt++) {
		await supervisor.getConnection(chosen.id).newSession('normal');
		const failed = next(
			supervisor,
			event => event.type === 'supervisor' && event.state.status === 'failed',
		);
		await t.throwsAsync(
			supervisor.prompt(chosen.id, 'fake-session', 'synthetic'),
		);
		await failed;
		t.is(supervisor.getState(chosen.id).restart.attempt, Math.min(attempt, 3));
		if (attempt <= 3) {
			const delay = 1000 * 2 ** (attempt - 1);
			t.is(
				supervisor.getState(chosen.id).restart.nextAttemptAt,
				new Date(clock.now() + delay).toISOString(),
			);
			const ready = next(
				supervisor,
				event => event.type === 'supervisor' && event.state.status === 'ready',
			);
			clock.advance(delay);
			await ready;
		}
	}
	t.is(clock.pending, 0);
	t.is(supervisor.getState(chosen.id).restart.nextAttemptAt, null);
	clock.advance(60_000);
	t.is(launches, 4);
	const results = await Promise.all([
		supervisor.restart(chosen),
		supervisor.restart(chosen),
	]);
	t.true(
		results.every(
			state => state.status === 'ready' && state.restart.attempt === 0,
		),
	);
	t.is(launches, 5);
});

test('an exited process cannot create a late approval while its failed turn is settling', async t => {
	const clock = new FakeClock();
	let ask: ConnectOptions['onPermission'];
	let release!: () => void;
	const settling = new Promise<void>(resolve => {
		release = resolve;
	});
	let approvals = 0;
	const supervisor = new ProjectSupervisor({
		clock,
		resolveRuntime: async () => ({ok: true, runtime}),
		clientInfo: {name: 'test', version: '0'},
		confirmTrust: async () => false,
		connect: async options => {
			ask = options.onPermission;
			const connection = await connectProject(options);
			if ('status' in connection) return connection;
			return {
				...connection,
				prompt: async (id, text) => {
					try {
						return await connection.prompt(id, text);
					} finally {
						await settling;
					}
				},
			};
		},
	});
	t.teardown(async () => {
		release();
		await supervisor.close();
	});
	const chosen = project('die-in-turn');
	await supervisor.ensureProcess(chosen);
	await supervisor.getConnection(chosen.id).newSession('normal');
	supervisor.subscribe(event => {
		if (event.type === 'turn' && event.events[0].type === 'permission')
			approvals++;
	});
	const failed = next(
		supervisor,
		event => event.type === 'supervisor' && event.state.status === 'failed',
	);
	const turn = t.throwsAsync(
		supervisor.prompt(chosen.id, 'fake-session', 'synthetic'),
	);
	await failed;
	if (!ask) throw new Error('Missing permission callback');
	const late = ask({
		sessionId: 'fake-session',
		toolCall: {toolCallId: 'late'},
		options: [{optionId: 'allow', name: 'Allow', kind: 'allow_once'}],
	});
	t.is(approvals, 0);
	release();
	await supervisor.stop(chosen.id);
	await turn;
	t.deepEqual(await late, {outcome: {outcome: 'cancelled'}});
});

test('pre-initialise failure, trust refusal and unsupported versions never schedule automatic launches', async t => {
	for (const mode of ['crash', 'refuse', 'old-version']) {
		const clock = new FakeClock();
		let launches = 0;
		const supervisor = new ProjectSupervisor({
			clock,
			resolveRuntime: async () => {
				launches++;
				return {ok: true, runtime};
			},
			clientInfo: {name: 'test', version: '0'},
			confirmTrust: async () => false,
		});
		t.teardown(() => supervisor.close());
		const chosen = project(mode);
		const state = await supervisor.ensureProcess(chosen);
		t.true(['failed', 'untrusted', 'unsupported'].includes(state.status));
		t.is(state.restart.limit, 0);
		t.is(clock.pending, 0);
		clock.advance(60_000);
		t.is(launches, 1);
	}
});

test('stop and quit cancel scheduled restarts and refuse changed recovery roots', async t => {
	for (const quit of [false, true]) {
		const clock = new FakeClock();
		const supervisor = new ProjectSupervisor({
			clock,
			resolveRuntime: async () => ({ok: true, runtime}),
			clientInfo: {name: 'test', version: '0'},
			confirmTrust: async () => false,
		});
		t.teardown(() => supervisor.close());
		const chosen = project('die-in-turn');
		await supervisor.ensureProcess(chosen);
		await supervisor.getConnection(chosen.id).newSession('normal');
		const failed = next(
			supervisor,
			event => event.type === 'supervisor' && event.state.status === 'failed',
		);
		await t.throwsAsync(
			supervisor.prompt(chosen.id, 'fake-session', 'synthetic'),
		);
		await failed;
		await t.throwsAsync(
			supervisor.restart({...chosen, canonicalRoot: project().canonicalRoot}),
			{code: 'NOT_FOUND'},
		);
		await t.throwsAsync(supervisor.restart({...chosen, id: randomUUID()}), {
			code: 'NOT_FOUND',
		});
		if (quit) await supervisor.close();
		else await supervisor.stop(chosen.id);
		t.is(clock.pending, 0);
		clock.advance(60_000);
		t.is(supervisor.getState(chosen.id).status, 'stopped');
		t.is(supervisor.getState(chosen.id).restart.nextAttemptAt, null);
	}
});
