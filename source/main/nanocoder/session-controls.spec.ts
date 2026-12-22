import test from 'ava';
import {createSessionControls} from '@/main/nanocoder/session-controls';
import type {NanocoderMode, ProjectConfigSelect} from '@/shared/ipc';

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return {promise, resolve, reject};
}

function config(provider = 'a', model = 'old') {
	return [
		{
			id: 'provider',
			type: 'select',
			category: 'model',
			name: 'provider',
			currentValue: provider,
			options: [
				{name: 'a', value: 'a'},
				{name: 'b', value: 'b'},
			],
		},
		{
			id: 'model',
			type: 'select',
			category: 'model',
			name: 'model',
			currentValue: model,
			options: [
				{name: 'old', value: 'old'},
				{name: 'confirmed', value: 'confirmed'},
			],
		},
	];
}

function fixture(perSessionModel = false) {
	const ready = new Set(['one', 'two']);
	let prompting = false;
	let transportConfig: (
		sessionId: string,
		id: ProjectConfigSelect['id'],
		value: string,
	) => Promise<unknown> = async () => config('b', 'confirmed');
	let transportMode: (
		sessionId: string,
		mode: NanocoderMode,
	) => Promise<unknown> = async () => ({});
	const calls: unknown[][] = [];
	const updates: string[] = [];
	const current = new Set(['one', 'two']);
	const controls = createSessionControls({
		isReady: id => ready.has(id),
		isPrompting: () => prompting,
		setReady: (id, value) => {
			if (value) ready.add(id);
			else ready.delete(id);
		},
		setMode: (id, mode) => {
			calls.push(['mode', id, mode]);
			return transportMode(id, mode);
		},
		setConfigOption: (id, key, value) => {
			calls.push(['config', id, key, value]);
			return transportConfig(id, key, value);
		},
		failure: (code, message) => Object.assign(new Error(message), {code}),
		perSessionModel,
	});
	controls.remember(
		'one',
		[{id: 'normal'}, {id: 'plan'}, {id: 'yolo'}, {id: 'future'}],
		config(),
	);
	controls.remember('two', [{id: 'normal'}], config());
	const stopObserving = controls.observeConfigOptions({
		isCurrentSession: sessionId => current.has(sessionId),
		onChange: sessionId => updates.push(sessionId),
	});
	return {
		controls,
		calls,
		updates,
		current,
		stopObserving,
		ready,
		prompting: (value: boolean) => {
			prompting = value;
		},
		config: (next: typeof transportConfig) => {
			transportConfig = next;
		},
		mode: (next: typeof transportMode) => {
			transportMode = next;
		},
	};
}

test('mode acknowledgement temporarily removes prompt readiness and restores it only on success (DEC-31)', async t => {
	const f = fixture();
	const pending = deferred<unknown>();
	f.mode(() => pending.promise);
	const changing = f.controls.setMode('one', 'plan');
	void changing.catch(() => undefined);
	t.false(f.ready.has('one'));
	t.is(f.controls.getSessionOffers('one'), undefined);
	pending.resolve({});
	t.deepEqual(await changing, {id: 'one', mode: 'plan'});
	t.true(f.ready.has('one'));
});

test('failed live mode remains unready and does not leak upstream details (DEC-31)', async t => {
	const f = fixture();
	f.mode(async () => {
		throw new Error('private fixture internals');
	});
	const error = await t.throwsAsync(f.controls.setMode('one', 'plan'));
	t.is(error?.message, 'Nanocoder did not set the plan mode');
	t.false(f.ready.has('one'));
	t.is(f.controls.getSessionOffers('one'), undefined);
});

test('current-session config notifications replace bounded process offers without changing mode authority (ACP-14 DEC-31)', t => {
	const f = fixture();
	f.prompting(true);
	const modes = f.controls.getSessionOffers('one')?.offeredModes;
	const next = config('b', 'confirmed');
	t.true(f.controls.updateConfigOptions('two', next));
	next[1].currentValue = 'old';
	t.is(
		f.controls.getSessionOffers('one')?.configOptions?.[1]?.currentValue,
		'confirmed',
	);
	t.deepEqual(f.controls.getSessionOffers('one')?.offeredModes, modes);
	t.true(f.controls.canPrompt());
	t.deepEqual(f.calls, []);
	t.deepEqual(f.updates, ['two']);
	t.false(f.controls.updateConfigOptions('two', config('b', 'confirmed')));
	t.deepEqual(f.updates, ['two']);
});

test('notifications cannot clear uncertain config or restore mode readiness (ACP-14 DEC-31)', async t => {
	const f = fixture();
	f.config(async () => {
		throw new Error('fixture refusal');
	});
	await t.throwsAsync(f.controls.setConfigOption('two', 'provider', 'b'));
	t.false(f.controls.updateConfigOptions('two', config('b', 'confirmed')));
	t.false(f.controls.canPrompt());
	t.is(f.controls.getSessionOffers('two')?.configOptions, undefined);
	const unready = fixture();
	unready.ready.delete('two');
	t.false(
		unready.controls.updateConfigOptions('two', config('b', 'confirmed')),
	);
	t.is(unready.controls.getSessionOffers('two'), undefined);
	t.deepEqual(f.updates, []);
	t.deepEqual(unready.updates, []);
});

test('a hostile notification frame whose property reads throw is ignored (ACP-14 SEC-07)', t => {
	const f = fixture();
	const hostile = new Proxy(
		{},
		{
			getOwnPropertyDescriptor() {
				throw new Error('secret getter');
			},
		},
	);
	t.false(f.controls.receiveConfigNotification(hostile));
});
