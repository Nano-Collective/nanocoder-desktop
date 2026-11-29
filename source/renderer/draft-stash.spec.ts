import test from 'ava';
import {
	createDraftActionGuard,
	formatStashMenuLabel,
	isBlockedStashTarget,
	isStashShortcut,
	routeStashShortcut,
	type StashRouteInput,
	type StashShortcutAction,
	type StashShortcutEvent,
} from '@/renderer/draft-stash';

// closest() checks the element itself and then its ancestors, as the DOM does.
// Supports a tag, .class, [attr] and [attr="value"], which is all the module uses.
class FakeTarget {
	constructor(
		readonly tag: string,
		private readonly attributes: Record<string, string> = {},
		private readonly parent: FakeTarget | null = null,
	) {}

	getAttribute(name: string): string | null {
		return this.attributes[name] ?? null;
	}

	closest(selectors: string): FakeTarget | null {
		for (let node: FakeTarget | null = this; node; node = node.parent) {
			if (node.matches(selectors)) return node;
		}
		return null;
	}

	private matches(selectors: string): boolean {
		return selectors
			.split(',')
			.some(selector => matchesSimple(this, selector.trim()));
	}
}

function matchesSimple(element: FakeTarget, selector: string): boolean {
	const attribute = /^\[([\w-]+)(?:="([^"]*)")?\]$/u.exec(selector);
	if (attribute) {
		const value = element.getAttribute(attribute[1]);
		return attribute[2] === undefined ? value !== null : value === attribute[2];
	}
	if (selector.startsWith('.')) {
		return (element.getAttribute('class') ?? '')
			.split(' ')
			.includes(selector.slice(1));
	}
	return element.tag === selector;
}

function asTarget(node: FakeTarget): EventTarget {
	return node as unknown as EventTarget;
}

function keyEvent(
	key: string,
	modifiers: Partial<Omit<StashShortcutEvent, 'key'>> = {},
): StashShortcutEvent {
	return {
		key,
		metaKey: false,
		ctrlKey: false,
		altKey: false,
		shiftKey: false,
		...modifiers,
	};
}

function route(input: Partial<StashRouteInput> = {}): StashShortcutAction {
	return routeStashShortcut({
		modalOpen: false,
		editable: true,
		blockedTarget: false,
		draft: 'fix the login bug',
		stashCount: 0,
		maxStashLength: 1000,
		...input,
	});
}

test('Cmd+S on macOS and Ctrl+S elsewhere match the stash shortcut', t => {
	t.true(isStashShortcut(keyEvent('s', {metaKey: true}), 'MacIntel'));
	t.true(isStashShortcut(keyEvent('s', {ctrlKey: true}), 'Win32'));
});

test('the key ignores case, and either modifier counts on any platform', t => {
	t.true(isStashShortcut(keyEvent('S', {metaKey: true})));
	t.true(isStashShortcut(keyEvent('S', {ctrlKey: true})));
	t.true(isStashShortcut(keyEvent('s', {ctrlKey: true}), 'MacIntel'));
	t.true(isStashShortcut(keyEvent('s', {metaKey: true}), 'Win32'));
});

test('Alt or Shift with the key does not match', t => {
	t.false(isStashShortcut(keyEvent('s', {metaKey: true, altKey: true})));
	t.false(isStashShortcut(keyEvent('s', {ctrlKey: true, shiftKey: true})));
	t.false(isStashShortcut(keyEvent('S', {metaKey: true, shiftKey: true})));
});

test('other keys, key repeat, IME composition and the key without a modifier do not match', t => {
	t.false(isStashShortcut(keyEvent('a', {metaKey: true})));
	t.false(isStashShortcut(keyEvent('Enter', {ctrlKey: true})));
	t.false(isStashShortcut(keyEvent('s')));
	t.false(isStashShortcut(keyEvent('S')));
	t.false(isStashShortcut(keyEvent('s', {metaKey: true, repeat: true})));
	t.false(isStashShortcut(keyEvent('s', {ctrlKey: true, repeat: true})));
	t.false(isStashShortcut(keyEvent('s', {metaKey: true, isComposing: true})));
	t.false(isStashShortcut(keyEvent('s', {ctrlKey: true, keyCode: 229})));
});

test('a modal, a read-only composer or a blocked target ignores the shortcut', t => {
	t.is(route({modalOpen: true}), 'ignore');
	t.is(route({editable: false}), 'ignore');
	t.is(route({blockedTarget: true}), 'ignore');
	t.is(route({blockedTarget: true, stashCount: 1, draft: ''}), 'ignore');
});

test('a modal wins over a draft that is too long to stash', t => {
	t.is(route({modalOpen: true, draft: 'x'.repeat(1001)}), 'ignore');
});

test('a draft inside the limit is stashed, whatever the stash holds', t => {
	t.is(route({stashCount: 0}), 'stash');
	t.is(route({stashCount: 1}), 'stash');
	t.is(route({stashCount: 4}), 'stash');
});

test('a draft over the limit is refused, and one at the limit is stashed', t => {
	t.is(route({draft: 'x'.repeat(1000)}), 'stash');
	t.is(route({draft: 'x'.repeat(1001)}), 'refuse-limit');
});

test('an empty stash does nothing for a blank draft', t => {
	t.is(route({draft: '', stashCount: 0}), 'noop');
	t.is(route({draft: ' \n\t ', stashCount: 0}), 'noop');
});

test('a blank draft restores the one stashed draft', t => {
	t.is(route({draft: '', stashCount: 1}), 'restore-single');
	t.is(route({draft: '   ', stashCount: 1}), 'restore-single');
});

test('a blank draft opens the menu when the stash holds two or more drafts', t => {
	t.is(route({draft: '', stashCount: 2}), 'open-menu');
	t.is(route({draft: '\n', stashCount: 7}), 'open-menu');
});

test('a blank draft is never refused for its length', t => {
	t.is(
		route({draft: ' '.repeat(2000), stashCount: 1, maxStashLength: 1000}),
		'restore-single',
	);
});

test('a negative stash count is treated as an empty stash', t => {
	t.is(route({draft: '', stashCount: -1}), 'noop');
});

test('no target, and a target without DOM methods, is never blocked', t => {
	t.false(isBlockedStashTarget(null));
	t.false(isBlockedStashTarget(new EventTarget()));
	t.false(isBlockedStashTarget({} as EventTarget));
});

test('a target inside the terminal, find bar or a stash-ignore region is blocked', t => {
	const terminal = new FakeTarget('div', {class: 'terminal-panel'});
	t.true(isBlockedStashTarget(asTarget(new FakeTarget('span', {}, terminal))));
	const findBar = new FakeTarget('div', {class: 'find-bar'});
	t.true(isBlockedStashTarget(asTarget(new FakeTarget('button', {}, findBar))));
	const ignored = new FakeTarget('section', {'data-stash-ignore': 'true'});
	t.true(isBlockedStashTarget(asTarget(new FakeTarget('button', {}, ignored))));
	const notIgnored = new FakeTarget('section', {'data-stash-ignore': 'false'});
	t.false(
		isBlockedStashTarget(asTarget(new FakeTarget('button', {}, notIgnored))),
	);
});

test('an input, a textarea or an editable region that is not the composer is blocked', t => {
	t.true(isBlockedStashTarget(asTarget(new FakeTarget('input'))));
	t.true(isBlockedStashTarget(asTarget(new FakeTarget('textarea'))));
	t.true(
		isBlockedStashTarget(
			asTarget(new FakeTarget('div', {contenteditable: ''})),
		),
	);
	t.true(
		isBlockedStashTarget(
			asTarget(new FakeTarget('input', {'data-composer-input': 'false'})),
		),
	);
	const editable = new FakeTarget('div', {contenteditable: 'true'});
	t.true(isBlockedStashTarget(asTarget(new FakeTarget('span', {}, editable))));
});

test('the composer textarea is not blocked, so the shortcut still stashes', t => {
	t.false(
		isBlockedStashTarget(
			asTarget(new FakeTarget('textarea', {'data-composer-input': 'true'})),
		),
	);
});

test('buttons and plain text are not blocked', t => {
	t.false(isBlockedStashTarget(asTarget(new FakeTarget('button'))));
	t.false(isBlockedStashTarget(asTarget(new FakeTarget('div'))));
});

test('a field inside the terminal panel is still blocked', t => {
	const terminal = new FakeTarget('section', {class: 'terminal-panel'});
	t.true(
		isBlockedStashTarget(
			asTarget(
				new FakeTarget('textarea', {'data-composer-input': 'true'}, terminal),
			),
		),
	);
});

test('the menu label numbers drafts from one and shows the preview', t => {
	t.is(
		formatStashMenuLabel('fix the login bug', 0),
		'draft 1 · fix the login bug',
	);
	t.is(formatStashMenuLabel('second draft', 2), 'draft 3 · second draft');
});

test('the menu preview collapses spaces and line breaks', t => {
	t.is(formatStashMenuLabel('  fix\n\nthe   bug ', 0), 'draft 1 · fix the bug');
});

test('a menu preview of exactly 60 characters is shown in full', t => {
	t.is(formatStashMenuLabel('c'.repeat(60), 1), `draft 2 · ${'c'.repeat(60)}`);
});

test('a long menu preview is cut to 60 characters, with an ellipsis', t => {
	t.is(
		formatStashMenuLabel('b'.repeat(100), 0),
		`draft 1 · ${'b'.repeat(59)}…`,
	);
});

test('a blank preview has a readable fallback', t => {
	t.is(formatStashMenuLabel(' \n ', 1), 'draft 2 · empty draft');
});

test('createDraftActionGuard prevents stash, send and queue from racing on the same draft (#73)', async t => {
	const guard = createDraftActionGuard();
	let resolveFirst!: () => void;
	const firstPending = new Promise<void>(resolve => {
		resolveFirst = resolve;
	});

	// Ordering 1: deferred stash blocks send and queue on the same thread scope.
	const stashRun = guard.run('p1:t1', () => firstPending);
	t.truthy(stashRun);
	t.true(guard.isBusy('p1:t1'));
	t.false(guard.isBusy('p1:t2'));
	let secondRan = false;
	t.is(
		guard.run('p1:t1', async () => {
			secondRan = true;
		}),
		null,
	);
	t.false(secondRan);

	// Different thread scope is independent and does not clear p1:t1's lock.
	const otherScope = guard.run('p1:t2', async () => 'ok');
	t.is(await otherScope, 'ok');
	t.true(guard.isBusy('p1:t1'));
	resolveFirst();
	await stashRun;
	t.false(guard.isBusy('p1:t1'));

	// Ordering 2: a rejected operation still releases the guard.
	let rejectSecond!: (error: Error) => void;
	const queueRun = guard.run(
		'p1:t1',
		() =>
			new Promise<void>((_, reject) => {
				rejectSecond = reject;
			}),
	);
	t.true(guard.isBusy('p1:t1'));
	rejectSecond(new Error('ipc failed'));
	if (!queueRun) return t.fail('Expected queueRun promise');
	await t.throwsAsync(() => queueRun, {message: 'ipc failed'});
	t.false(guard.isBusy('p1:t1'));
});
