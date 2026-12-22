import test from 'ava';
import {createLookup} from '@/main/nanocoder/runtime-lookup';

type Result = {ok: true; value: string} | {ok: false; message: string};

function lookupOf(results: Array<Result | Error>) {
	let calls = 0;
	const lookup = createLookup(async () => {
		const next = results[Math.min(calls++, results.length - 1)];
		if (next instanceof Error) throw next;
		return next;
	});
	return {lookup, calls: () => calls};
}

test('does not remember a failure, so Nanocoder installed later is found', async t => {
	const {lookup, calls} = lookupOf([
		{ok: false, message: 'not installed'},
		{ok: true, value: 'installed'},
	]);
	t.deepEqual(await lookup(), {ok: false, message: 'not installed'});
	t.deepEqual(await lookup(), {ok: true, value: 'installed'});
	t.is(calls(), 2);
	t.deepEqual(await lookup(), {ok: true, value: 'installed'});
	t.is(calls(), 2);
});
