import test from 'ava';
import {connectNanocoder, NanocoderFailure} from '@/main/nanocoder/acp-client';
import {
	clientInfo,
	createWorkFolder,
	requireCli,
	runtime,
	setupProject,
} from '@/main/nanocoder/fixtures/real-nanocoder';
import {trustDirectory} from '@/main/nanocoder/trust';
import type {NanocoderMode} from '@/shared/ipc';

const folder = createWorkFolder('nd-controls-real-');
test.before(requireCli);
test.after.always(folder.remove);

test('pinned ACP live mode changes acknowledge before readiness, and unknown modes fail closed (ACP-13 DEC-31)', async t => {
	t.timeout(120_000);
	const {root, provider, env} = await setupProject(folder.work, 'mode', []);
	t.teardown(() => provider.close());
	await trustDirectory({runtime, root, env});
	const connection = await connectNanocoder({runtime, root, env, clientInfo});
	t.teardown(() => connection.close());
	const session = await connection.newSession('normal');
	const changing = connection.setMode(session.id, 'plan');
	t.is(connection.getSessionOffers(session.id), undefined);
	t.deepEqual(await changing, {id: session.id, mode: 'plan'});
	t.truthy(connection.getSessionOffers(session.id));
	await t.throwsAsync(
		connection.setMode(session.id, 'future' as NanocoderMode),
		{instanceOf: NanocoderFailure},
	);
	t.truthy(connection.getSessionOffers(session.id));
	t.deepEqual(await connection.setMode(session.id, 'normal'), {
		id: session.id,
		mode: 'normal',
	});
});
