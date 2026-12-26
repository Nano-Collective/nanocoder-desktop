import test from 'ava';
import {threadHistoryFixture} from '@/main/store/fixtures/thread-history';
import {usageHistory, usageSelection} from '@/main/store/usage-history';

const now = new Date(2026, 11, 26, 12).getTime();
const selection = {provider: 'OpenRouter', model: 'vendor/model:free'};

test('only opted-in live turns survive a restart, once and without copying titles', t => {
	const f = threadHistoryFixture(t);
	const history = usageHistory(f.database, () => now);
	const turn = f.patch.turns[0];
	turn.timing = {startedAt: now - 1000, endedAt: now};
	f.repository.apply(f.scope, f.patch);
	t.is(history.begin(), null);
	t.false(history.read().enabled);
	history.change('enable');
	const generation = history.begin();
	if (generation === null) return t.fail('Recording not enabled');
	history.record(generation, turn.id, now, selection, {
		totalTokens: 20,
		cost: 0.02,
	});
	history.record(generation, turn.id, now, selection, {totalTokens: 80});
	f.database.exec("UPDATE thread SET title = 'Renamed'");
	f.reopen();
	const reopened = usageHistory(f.database, () => now);
	t.deepEqual(reopened.read().rows, [
		{
			...selection,
			at: now,
			title: 'Renamed',
			threadId: f.scope.threadId,
			tokens: 20,
			estimate: 0.02,
		},
	]);
	f.database.exec('UPDATE thread SET removal_expires_at = 1');
	t.deepEqual(reopened.read().rows, []);
	f.database.exec('DELETE FROM thread');
	t.is(f.database.prepare('SELECT count(*) AS n FROM usage_turn').get()?.n, 0);
});

test('pause, resume and clear invalidate in-flight writes without deleting conversations', t => {
	const f = threadHistoryFixture(t);
	const history = usageHistory(f.database, () => now);
	const turn = f.patch.turns[0];
	turn.timing = {startedAt: now, endedAt: now};
	f.repository.apply(f.scope, f.patch);
	history.change('enable');
	const first = history.begin();
	if (first === null) return t.fail('Recording not enabled');
	history.change('pause');
	t.is(history.begin(), null);
	history.change('enable');
	const second = history.begin();
	if (second === null) return t.fail('Recording not resumed');
	history.record(first, turn.id, now, selection);
	t.is(history.read().rows.length, 0);
	history.record(second, turn.id, now, selection);
	t.like(history.read().rows[0], {tokens: null, estimate: null});
	history.change('clear');
	history.record(second, turn.id, now, selection);
	t.deepEqual(history.read().rows, []);
	t.true(history.read().enabled);
	t.truthy(f.repository.read(f.scope));
});

test('retention uses local midnights and also prunes when reopened while paused', t => {
	const f = threadHistoryFixture(t);
	const history = usageHistory(f.database, () => now);
	const turn = f.patch.turns[0];
	turn.timing = {startedAt: now, endedAt: now};
	f.repository.apply(f.scope, f.patch);
	history.change('enable');
	const generation = history.begin();
	if (generation === null) return t.fail('Recording not enabled');
	history.record(generation, turn.id, now, selection, {
		totalTokens: 0,
		cost: 0,
	});
	t.like(history.change('pause').rows[0], {tokens: null, estimate: null});
	f.reopen();
	t.is(
		usageHistory(f.database, () => +new Date(2027, 0, 24, 23)).read().rows
			.length,
		1,
	);
	usageHistory(f.database, () => +new Date(2027, 0, 25));
	t.is(f.database.prepare('SELECT count(*) AS n FROM usage_turn').get()?.n, 0);
});

test('selection keeps confirmed labels, not endpoints, keys or unbounded text', t => {
	for (const model of [
		selection.model,
		'https://private.invalid',
		'sk-' + 'a'.repeat(30),
		'm'.repeat(300),
		'/Users/person/model',
		'bad\u202elabel',
	]) {
		const result = usageSelection([
			{id: 'model', name: 'Model', currentValue: model, options: []},
			{
				id: 'provider',
				name: 'Provider',
				currentValue: 'Z.ai Coding',
				options: [],
			},
		]);
		t.deepEqual(result, {
			provider: 'Z.ai Coding',
			model: model === selection.model ? model : null,
		});
	}
	t.deepEqual(usageSelection(undefined), {provider: null, model: null});
});
