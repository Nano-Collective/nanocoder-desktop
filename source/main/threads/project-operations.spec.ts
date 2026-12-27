import test, {type ExecutionContext} from 'ava';
import {IpcFailure} from '@/main/ipc/handle-request';
import {createProjectOperations} from '@/main/threads/project-operations';

function fixture() {
	const projects = new Map(
		['project', 'other'].map(id => [
			id,
			{
				canonicalRoot: `/fixture/${id}`,
				sessionCwd: `/fixture/${id}`,
				trusted: true,
			},
		]),
	);
	const threads = new Map<
		string,
		{sessionCwd: string; nanocoderSessionId: string | null}
	>([
		[
			'project/thread',
			{sessionCwd: '/fixture/project', nanocoderSessionId: null},
		],
		[
			'other/thread',
			{sessionCwd: '/fixture/other', nanocoderSessionId: 'saved'},
		],
	]);
	const connections = new Map<string, object>([['project', {}]]);
	const operations = createProjectOperations({
		getProject: id => projects.get(id),
		getThread: (id, threadId) => threads.get(`${id}/${threadId}`),
		getConnection: id => connections.get(id),
	});
	return {operations, projects, threads, connections};
}

function required<K, V>(values: ReadonlyMap<K, V>, key: K): V {
	const value = values.get(key);
	if (value === undefined) throw new Error('Missing fixture value');
	return value;
}

function throwsCode(
	t: ExecutionContext,
	work: () => unknown,
	code: IpcFailure['code'],
) {
	const error = t.throws(work, {instanceOf: IpcFailure});
	t.is(error?.code, code);
}

async function rejectsCode(
	t: ExecutionContext,
	work: Promise<unknown>,
	code: IpcFailure['code'],
) {
	const error = await t.throwsAsync(work, {instanceOf: IpcFailure});
	t.is(error?.code, code);
	return error;
}

for (const change of ['missing', 'untrusted', 'cwd'] as const) {
	test(`lease acquisition refuses ${change} project ownership before work (SEC-17)`, async t => {
		const {operations, projects} = fixture();
		if (change === 'missing') projects.delete('project');
		if (change === 'untrusted') required(projects, 'project').trusted = false;
		if (change === 'cwd')
			required(projects, 'project').sessionCwd = '/elsewhere';
		await rejectsCode(
			t,
			operations.runProjectOperation('project', 'controls', async () => {
				t.fail('Invalid project must not perform work');
			}),
			change === 'missing' ? 'NOT_FOUND' : 'DENIED',
		);
		t.false(operations.isBusy('project'));
	});
}

test('binding refuses unknown, foreign and replaced thread ownership', async t => {
	const {operations, threads} = fixture();
	await operations
		.runProjectOperation('project', 'controls', async lease => {
			throwsCode(t, () => operations.bindThread(lease, 'unknown'), 'NOT_FOUND');
			threads.set('project/foreign', {
				sessionCwd: '/fixture/other',
				nanocoderSessionId: 'foreign',
			});
			throwsCode(t, () => operations.bindThread(lease, 'foreign'), 'DENIED');
			operations.bindThread(lease, 'thread');
			operations.bindThread(lease, 'thread');
			throwsCode(t, () => operations.bindThread(lease, 'foreign'), 'DENIED');
			threads.delete('project/thread');
			throwsCode(t, () => operations.assertCurrent(lease), 'NOT_FOUND');
		})
		.catch(error => t.true(error instanceof IpcFailure));
});

test('ACP-09 cancellation accepts a launching prompt’s first bound connection only', async t => {
	const {operations, connections} = fixture();
	connections.delete('project');
	await operations.runProjectOperation(
		'project',
		'prompt',
		async lease => {
			const connection = {};
			await rejectsCode(
				t,
				operations.runCancellationStep(lease, async () => {
					connections.set('project', connection);
				}),
				'AGENT_UNAVAILABLE',
			);
			connections.delete('project');
			await operations.runCancellationStep(lease, async () => {
				connections.set('project', connection);
				operations.bindConnection(lease, connection);
			});
			await rejectsCode(
				t,
				operations.runCancellationStep(lease, async () => {
					connections.set('project', {});
				}),
				'AGENT_UNAVAILABLE',
			);
			connections.set('project', connection);
		},
		{threadId: 'thread'},
	);
});

test('CHAT-17 independent thread leases keep mutations exclusive and invalidate only their owner', async t => {
	const {operations, threads} = fixture();
	threads.set('project/peer', {
		sessionCwd: '/fixture/project',
		nanocoderSessionId: 'peer',
	});
	await operations.runProjectOperation(
		'project',
		'prompt',
		async first => {
			const run = (kind: string, threadId?: string) =>
				operations.runProjectOperation('project', kind, async () => {}, {
					threadId,
				});
			await rejectsCode(t, run('prompt', 'thread'), 'BUSY');
			await rejectsCode(t, run('git-write'), 'BUSY');
			await rejectsCode(t, run('checkpoint', 'peer'), 'BUSY');
			await rejectsCode(
				t,
				operations.runMetadataOperation(
					'project',
					'archive-thread',
					async () => {},
					{threadId: 'peer'},
				),
				'BUSY',
			);
			await rejectsCode(
				t,
				operations.runProjectOperation(
					'project',
					'resume',
					async second => {
						operations.invalidateThread('project', 'peer');
						t.true(second.signal.aborted);
						operations.assertCurrent(first);
					},
					{threadId: 'peer'},
				),
				'AGENT_UNAVAILABLE',
			);
			t.true(operations.isBusy('project'));
		},
		{threadId: 'thread'},
	);
	t.false(operations.isBusy('project'));
});
