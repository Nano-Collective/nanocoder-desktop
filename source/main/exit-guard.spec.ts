import test from 'ava';
import {createExitGuard, type ExitChoice} from '@/main/exit-guard';

function fixture(options: {enabled?: boolean} = {}) {
	let unfinished: string[] = ['b'];
	const listeners = new Set<() => void>();
	const asked: string[][] = [];
	const scopes: string[] = [];
	let answer: ExitChoice | Error | Promise<ExitChoice> = 'stay';
	let enabled = options.enabled ?? true;
	const guard = createExitGuard({
		enabled: () => enabled,
		unfinished: () => unfinished,
		confirm: async (ids, scope) => {
			asked.push([...ids]);
			scopes.push(scope);
			const value = await answer;
			if (value instanceof Error) throw value;
			return value;
		},
		onChange: listener => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	});
	const event = () => {
		const state = {prevented: false};
		return {
			state,
			preventDefault: () => {
				state.prevented = true;
			},
		};
	};
	return {
		guard,
		asked,
		scopes,
		listeners,
		event,
		setAnswer: (value: typeof answer) => {
			answer = value;
		},
		setUnfinished: (value: string[]) => {
			unfinished = value;
		},
		setEnabled: (value: boolean) => {
			enabled = value;
		},
		changed: () => {
			for (const listener of [...listeners]) listener();
		},
	};
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test('CHAT-22 with nothing unfinished, or switched off, exit is not stopped and nothing is asked', async t => {
	const f = fixture();
	f.setUnfinished([]);
	const idle = f.event();
	f.guard.check(idle, () => t.fail('proceed is not needed'), 'quit');
	t.false(idle.state.prevented);
	f.setUnfinished(['b']);
	f.setEnabled(false);
	const off = f.event();
	f.guard.check(off, () => t.fail('proceed is not needed'), 'quit');
	t.false(off.state.prevented);
	await settle();
	t.deepEqual(f.asked, []);
});

test('CHAT-22 an unfinished turn stops the exit and asks, naming the projects', async t => {
	const f = fixture();
	f.setUnfinished(['b', 'c']);
	const event = f.event();
	f.guard.check(event, () => t.fail('not yet'), 'quit');
	t.true(event.state.prevented);
	await settle();
	t.deepEqual(f.asked, [['b', 'c']]);
	t.deepEqual(f.scopes, ['quit']);
});

test('CHAT-22 cancel and quit proceeds once, and later exits in that quit are not asked again', async t => {
	const f = fixture();
	f.setAnswer('cancel');
	let proceeded = 0;
	f.guard.check(f.event(), () => (proceeded += 1), 'quit');
	await settle();
	t.is(proceeded, 1);
	const later = f.event();
	f.guard.check(later, () => t.fail('no second proceed'), 'window-1');
	t.false(later.state.prevented);
	t.is(f.asked.length, 1);
});

test('CHAT-22 a question that cannot be shown never ends the turn', async t => {
	const f = fixture();
	f.setAnswer(new Error('no dialog'));
	const event = f.event();
	f.guard.check(event, () => t.fail('a failed question must not exit'), 'quit');
	await settle();
	t.true(event.state.prevented);
});
