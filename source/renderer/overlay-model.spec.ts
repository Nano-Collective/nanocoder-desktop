import test from 'ava';
import {
	filterActions,
	filterPalette,
	importedToast,
	notifyImported,
	type PaletteAction,
	undoToastQueue,
} from '@/renderer/overlay-model';

function action(id: string, label: string, keywords = ''): PaletteAction {
	return {id, label, icon: 'thread', keywords, run() {}};
}

test('equal palette ranks keep the source order including disabled actions', t => {
	const actions = [
		action('one', 'open one'),
		{...action('two', 'open two'), disabledReason: 'unavailable'},
	];
	t.deepEqual(filterActions(actions, 'open'), actions);
	t.deepEqual(filterActions(actions, 'two'), [actions[1]]);
});

test('Greek sigma matches regardless of whether the query ends at the sigma', t => {
	const threads = [
		{...action('greek', 'ΟΣΑ'), archived: false, current: false},
	];
	t.is(filterPalette([], threads, 'ΟΣ')[0]?.results[0]?.id, 'greek');
	t.is(filterPalette([], threads, 'οσ')[0]?.results[0]?.id, 'greek');
});

test('CHAT-03 empty search shows five recent chats, while a project and title find archived matches', t => {
	const threads = Array.from({length: 7}, (_, index) => ({
		...action(String(index), `Audit log ${index}`),
		archived: index === 0,
		current: false,
		projectName: 'tide',
	}));
	const recent = filterPalette([], threads, '');
	t.deepEqual(
		recent[0].results.map(item => item.id),
		['1', '2', '3', '4', '5'],
	);
	t.is(filterPalette([], threads, 'tide log 0')[0]?.id, 'archived-threads');
});

function undoFixture() {
	let now = 0;
	let sequence = 0;
	const timers = new Map<number, {at: number; callback(): void}>();
	const updates: import('@/renderer/overlay-model').UndoToast[][] = [];
	const queue = undoToastQueue(
		{
			now: () => now,
			schedule(callback, delay) {
				const id = ++sequence;
				timers.set(id, {at: now + delay, callback});
				return () => timers.delete(id);
			},
		},
		items => updates.push(items),
	);
	return {
		queue,
		updates,
		timers,
		advance(milliseconds: number) {
			const end = now + milliseconds;
			for (;;) {
				const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
				if (!next || next[1].at > end) break;
				now = next[1].at;
				timers.delete(next[0]);
				next[1].callback();
			}
			now = end;
		},
	};
}

test('failed and rejected undo actions stay visible with an error until their exact expiry', async t => {
	const f = undoFixture();
	f.queue.push({message: 'removed', expiresAt: 250, undo: async () => false});
	t.false(await f.queue.undoLatest());
	t.is(f.updates.at(-1)?.[0]?.error, 'could not undo. try again.');
	f.advance(249);
	t.is(f.updates.at(-1)?.length, 1);
	f.advance(1);
	t.deepEqual(f.updates.at(-1), []);
	f.queue.push({
		message: 'changed',
		expiresAt: 400,
		undo: async () => {
			throw new Error('offline');
		},
	});
	t.false(await f.queue.undoLatest());
	t.is(f.updates.at(-1)?.[0]?.error, 'could not undo. try again.');
});

test('import notice fires once, only after a successful metadata import (E-52)', async t => {
	const notices: string[] = [];
	const requested: string[] = [];
	const importSession = notifyImported(
		async id => {
			requested.push(id);
			return true;
		},
		message => notices.push(message),
	);
	t.true(await importSession('session-a'));
	t.deepEqual(requested, ['session-a']);
	t.deepEqual(notices, [importedToast]);
	t.is(
		importedToast,
		'thread metadata imported. selection and draft unchanged.',
	);
});
