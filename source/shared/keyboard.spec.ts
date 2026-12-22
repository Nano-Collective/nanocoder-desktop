import test from 'ava';
import {
	ariaKeyboardChord,
	captureKeyboardChord,
	defaultKeyboardBindings,
	formatKeyboardChord,
	keyboardBindingConflict,
	matchesKeyboardChord,
	matchKeyboardAction,
	sidebarShortcut,
	sidebarShortcutAvailable,
	validateKeyboardBinding,
} from '@/shared/keyboard';

test('TERM-04 issue 74 a repeated panel shortcut still belongs to the workspace', t => {
	const bindings = {...defaultKeyboardBindings, files: 'Mod+D'};
	const repeat = {key: 'd', ctrlKey: true, repeat: true};
	t.is(matchKeyboardAction(bindings, repeat, false), 'files');
	t.is(captureKeyboardChord(repeat, false), null);
});

test('A11Y-03 issue 74 displays equivalent visual and ARIA shortcut labels', t => {
	t.is(formatKeyboardChord('Mod+Shift+O', true), '⌘⇧O');
	t.is(formatKeyboardChord('Mod+Shift+O', false), 'Ctrl+Shift+O');
	t.is(ariaKeyboardChord('Mod+Shift+O', true), 'Meta+Shift+O');
	t.is(ariaKeyboardChord('Mod+Shift+O', false), 'Control+Shift+O');
	t.is(ariaKeyboardChord('Control+Plus', true), 'Control+Plus');
	t.is(formatKeyboardChord('Control+Plus', true), '⌃+');
	t.is(formatKeyboardChord('Escape', false), 'Esc');
});

test('A11Y-01 issue 74 names fixed and configurable shortcut owners', t => {
	const reserved = {
		Enter: 'send message',
		'Shift+Enter': 'insert a newline',
		Escape: 'close a menu or dialog',
		'5': 'choose an approval option',
		'Control+Shift+Tab': 'leave the terminal',
		F6: 'move between workspace regions',
		'Shift+F6': 'move between workspace regions',
		'Meta+F6': 'move between workspace regions',
		'Control+Shift+F6': 'move between workspace regions',
		'Mod+F': 'find',
		'Control+F': 'find',
		'Mod+P': 'go to file',
		'Mod+Z': 'undo',
		'Meta+S': 'stash or restore draft',
		'Mod+N': 'new thread',
		'Control+Shift+O': 'toggle files',
		'?': 'keyboard shortcuts',
	};
	for (const [chord, owner] of Object.entries(reserved)) {
		t.is(
			keyboardBindingConflict(defaultKeyboardBindings, 'palette', chord),
			owner,
			chord,
		);
		t.true(
			validateKeyboardBinding(
				defaultKeyboardBindings,
				'palette',
				chord,
			)?.includes(owner),
			chord,
		);
	}
	t.is(
		validateKeyboardBinding(defaultKeyboardBindings, 'palette', 'Mod+K'),
		null,
	);
	t.is(validateKeyboardBinding(defaultKeyboardBindings, 'palette', 'F8'), null);
});

test('a saved workspace action can own the default sidebar shortcut', t => {
	const bindings = {...defaultKeyboardBindings, newThread: 'Mod+B'};
	t.true(sidebarShortcutAvailable(bindings, true));
	t.false(sidebarShortcutAvailable(bindings, false));
	t.is(formatKeyboardChord(sidebarShortcut(true), true), '⌃⌘B');
	t.is(ariaKeyboardChord(sidebarShortcut(true), true), 'Control+Meta+B');
	t.true(
		matchesKeyboardChord(
			sidebarShortcut(true),
			{key: 'b', ctrlKey: true, metaKey: true},
			true,
		),
	);
	t.false(
		matchesKeyboardChord(
			sidebarShortcut(true),
			{key: 'b', metaKey: true},
			true,
		),
	);
	t.is(formatKeyboardChord(sidebarShortcut(false), false), 'Ctrl+B');
	t.true(sidebarShortcutAvailable(defaultKeyboardBindings, false));
	t.is(validateKeyboardBinding(bindings, 'newThread', 'Mod+B'), null);
	t.is(
		matchKeyboardAction(bindings, {key: 'b', metaKey: true}, true),
		'newThread',
	);
});
