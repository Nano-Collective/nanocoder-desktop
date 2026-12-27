import test from 'ava';
import {
	controlsForThread,
	createProjectControlsController,
} from '@/renderer/project-controls';
import {CONFIG_UNCERTAINTY_REASON} from '@/shared/control-reasons';
import type {IpcResult, ProjectControls, ProjectEvent} from '@/shared/ipc';

const offers: ProjectControls = {
	projectId: 'project',
	threadId: 'side',
	revision: 'before',
	modelScope: 'thread',
	modelGate: {enabled: true, reason: null},
	configOptions: [
		{
			id: 'model',
			name: 'Model',
			currentValue: 'old',
			options: [
				{name: 'Old', value: 'old'},
				{name: 'New', value: 'new'},
			],
		},
	],
};
const failure = {
	ok: false,
	error: {
		code: 'AGENT_UNAVAILABLE',
		message: 'Model change failed',
		retryable: false,
	},
} as const;
const ok = (value: ProjectControls): IpcResult<ProjectControls> => ({
	ok: true,
	value,
});

test('CHAT-10 a newly selected chat never targets the previous provider setup owner', t => {
	const next = controlsForThread(offers, 'main');
	t.is(next?.threadId, 'main');
	t.deepEqual(next?.configOptions, []);
});

test('ACP-14 a thread invalidation during a failed model change refreshes only its own offers before unlocking', async t => {
	let emit!: (event: ProjectEvent) => void;
	const reads: (string | undefined)[] = [];
	const uncertain = {
		...offers,
		revision: 'uncertain',
		configOptions: [],
		modelGate: {enabled: false, reason: CONFIG_UNCERTAINTY_REASON},
	};
	const unlocked: string[] = [];
	const controller = createProjectControlsController({
		threadId: 'side',
		bridge: {
			onProjectEvent(listener) {
				emit = listener;
				return () => {};
			},
			getProjectControls: async ({threadId}) => {
				reads.push(threadId);
				return ok(reads.length === 1 ? offers : uncertain);
			},
			setProjectDefaultMode: async () => failure,
			setProjectConfigOption: async () => {
				for (const sequence of [1, 2])
					emit({
						type: 'project-controls',
						projectId: 'project',
						sequence,
						controls: {...offers, threadId: 'main'},
					});
				t.deepEqual(reads, ['side']);
				return failure;
			},
		},
		onChange: state => {
			if (!state.pending && state.controls)
				unlocked.push(state.controls.revision);
		},
	});
	await controller.selectProject('project');
	unlocked.length = 0;
	t.false(await controller.setConfig('model', 'new'));
	t.deepEqual(reads, ['side', 'side']);
	t.deepEqual(unlocked, ['uncertain']);
	t.deepEqual(controller.getState().controls, uncertain);
	t.is(controller.getState().error, failure.error.message);
});

for (const pending of [false, true]) {
	test(`CHAT-10 returning to idle refreshes a ${pending ? 'pending' : 'completed'} read from the running turn`, async t => {
		let finish!: (value: IpcResult<ProjectControls>) => void;
		const stale = new Promise<IpcResult<ProjectControls>>(resolve => {
			finish = resolve;
		});
		let reads = 0;
		const controller = createProjectControlsController({
			threadId: 'side',
			bridge: {
				onProjectEvent: () => () => {},
				getProjectControls: async () => (++reads === 2 ? stale : ok(offers)),
				setProjectDefaultMode: async () => failure,
				setProjectConfigOption: async () => failure,
			},
			onChange: () => {},
		});
		await controller.selectProject('project');
		const loading = controller.reload();
		if (pending) await controller.onIdle();
		finish(ok({...offers, modelGate: {enabled: false, reason: 'busy'}}));
		await loading;
		if (!pending) await controller.onIdle();
		t.is(reads, 3);
		t.deepEqual(controller.getState().controls, offers);
		t.false(controller.getState().loading);
	});
}
