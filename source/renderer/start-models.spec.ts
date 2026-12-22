import test from 'ava';
import {createStartModelsController} from '@/renderer/start-models';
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
