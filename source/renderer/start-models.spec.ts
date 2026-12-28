import test from 'ava';
import {
	createProviderPeers,
	createStartModelsController,
} from '@/renderer/start-models';
import type {IpcResult, StartModels} from '@/shared/ipc';

function list(provider: string, projectId = 'p'): StartModels {
	return {
		projectId,
		providers: ['alpha', 'beta'],
		provider,
		model: `${provider}-1`,
		models: [`${provider}-1`, `${provider}-2`],
	};
}

function setup() {
	const asked: Array<string | undefined> = [];
	let fail = false;
	const states: Array<ReturnType<typeof controller.getState>> = [];
	const controller = createStartModelsController({
		bridge: {
			listStartModels: async request => {
				asked.push(request.provider);
				const result: IpcResult<StartModels> = fail
					? {ok: false, error: {code: 'UNAVAILABLE', message: 'no models'}}
					: {ok: true, value: list(request.provider ?? 'alpha')};
				return result;
			},
		},
		onChange: state => states.push(state),
	});
	return {
		controller,
		asked,
		fail: () => {
			fail = true;
		},
	};
}

test('DEC-51 the held choice is forgotten once the first message is sent', async t => {
	const {controller} = setup();
	await controller.select('p', 't1');
	await controller.setConfig('model', 'alpha-2');
	controller.forget('t1');
	t.is(controller.startFor('t1'), undefined);
});

test('CHAT-10 a newly added provider is confirmed before the first send', async t => {
	const {controller} = setup();
	await controller.select('p', 'draft');
	await controller.reload('beta');
	t.deepEqual(controller.startFor('draft'), {
		provider: 'beta',
		model: 'beta-1',
	});
});

test('CHAT-10 model discovery sends only real thread identities, including on provider changes', async t => {
	const requests: unknown[] = [];
	const controller = createStartModelsController({
		bridge: {
			listStartModels: async request => {
				requests.push(request);
				return {ok: true, value: list(request.provider ?? 'alpha')};
			},
		},
		onChange: () => {},
	});
	await controller.select('p', 'main');
	await controller.setConfig('provider', 'beta');
	await controller.select('p', null, 'local-key');
	t.deepEqual(requests, [
		{projectId: 'p', threadId: 'main'},
		{projectId: 'p', threadId: 'main', provider: 'beta'},
		{projectId: 'p'},
	]);
	t.is(controller.getState().controls?.threadId, null);
});

test('CHAT-10 a side draft keeps its model through thread creation and a cancelled first send', async t => {
	const {controller} = setup();
	await controller.select('p', null, 'side');
	await controller.setConfig('provider', 'beta');
	await controller.setConfig('model', 'beta-2');
	await controller.select('p', 'child', 'side');
	t.is(controller.getState().controls?.threadId, 'child');
	const choice = {provider: 'beta', model: 'beta-2'};
	t.deepEqual(controller.startFor('side'), choice);
	await controller.select(null, null);
	await controller.select('p', 'child', 'side');
	t.deepEqual(controller.startFor('side'), choice);
	controller.forget('side');
	t.is(controller.startFor('side'), undefined);
});

test('CHAT-10 only shared provider additions refresh other drafts', async t => {
	const peers = createProviderPeers();
	const announcements: string[] = [];
	peers.join(async projectId => announcements.push(projectId));
	const controller = createStartModelsController({
		peers,
		bridge: {
			listStartModels: async ({provider}) => ({
				ok: true,
				value: list(provider ?? 'alpha'),
			}),
		},
		onChange: () => {},
	});
	await controller.select('p', 'main');
	t.is(await controller.reload('beta', 'beta-2', {threadId: 'main'}), 'beta-2');
	t.deepEqual(announcements, []);
	await controller.reload('alpha');
	t.deepEqual(announcements, ['p']);
});
