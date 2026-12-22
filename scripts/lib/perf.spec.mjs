import test from 'ava';
import {BUDGETS, verdict} from './perf.mjs';

test('PERF-05 to PERF-08 budgets are the ones in the testing strategy', t => {
	t.deepEqual(BUDGETS, {
		'PERF-05': 300,
		'PERF-06': 500,
		'PERF-07': 5000,
		'PERF-08': 1000,
	});
});

test('a measurement passes at its budget and fails above it', t => {
	t.deepEqual(verdict('PERF-05', 300), {ok: true, budget: 300});
	t.deepEqual(verdict('PERF-05', 300.5), {ok: false, budget: 300});
	t.deepEqual(verdict('PERF-07', 12), {ok: true, budget: 5000});
	t.throws(() => verdict('PERF-99', 1), {message: /No budget/});
});
