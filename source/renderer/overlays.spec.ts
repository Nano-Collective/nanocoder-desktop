import test from 'ava';
import {Children, createElement, isValidElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {OverlayRequest, UndoToast} from '@/renderer/overlay-model';
import {overlayRules} from '@/renderer/overlay-model';
import {OverlayProvider, PaletteButton, UndoNotice} from '@/renderer/overlays';
import {defaultKeyboardBindings} from '@/shared/keyboard';

function rules(busy: OverlayRequest[] = []) {
	const calls: string[] = [];
	const controller = overlayRules({
		canClose: request => !busy.includes(request),
		hide() {
			calls.push('hide');
		},
		onClosed(request) {
			calls.push(`closed:${request}`);
		},
	});
	return {controller, calls};
}

test('#74 the palette button exposes the configured shortcut in its hint and accessibility metadata', t => {
	const html = renderToStaticMarkup(
		createElement(OverlayProvider, {
			actions: [],
			bindings: {...defaultKeyboardBindings, palette: 'Shift+F8'},
			renderDialog: () => null,
			children: createElement(PaletteButton),
		}),
	);
	t.true(html.includes('aria-keyshortcuts="Shift+F8"'));
	t.regex(html, /<kbd[^>]*>(?:Shift\+|⇧)F8<\/kbd>/);
});

test('#204 a busy dialog opened over another refuses close, and closeIf still returns to the one underneath', t => {
	const {controller, calls} = rules(['diagnostics']);
	t.true(controller.open('settings'));
	t.true(controller.open('diagnostics', 'settings'));
	t.false(controller.close());
	t.is(controller.current(), 'diagnostics');
	t.true(controller.closeIf('diagnostics'));
	t.is(controller.current(), 'settings');
	t.is(controller.returnTo(), null);
	t.deepEqual(calls, ['closed:settings', 'closed:diagnostics']);
});

test('undo notice is visible, keyboard reachable, and reports failure without taking focus', t => {
	const item: UndoToast = {
		id: 1,
		message: 'thread archived',
		expiresAt: 1000,
		undo: async () => false,
		undoing: false,
		error: 'could not undo. try again.',
	};
	const html = renderToStaticMarkup(
		createElement(UndoNotice, {item, onUndo() {}}),
	);
	t.true(html.includes('thread archived'));
	t.true(html.includes('could not undo. try again.'));
	t.true(html.includes('aria-label="undo: thread archived"'));
	t.true(html.includes('type="button"'));
	t.false(html.includes('autofocus'));
	t.false(html.includes('tabindex="-1"'));
	const notice = UndoNotice({item, onUndo() {}});
	const button = Children.toArray(notice.props.children).at(-1);
	t.true(isValidElement(button));
	if (!isValidElement(button)) return;
	let focusDefaultPrevented = false;
	const mouseDown = (
		button.props as unknown as {
			onMouseDown(event: {preventDefault(): void}): void;
		}
	).onMouseDown;
	mouseDown({
		preventDefault() {
			focusDefaultPrevented = true;
		},
	});
	t.true(focusDefaultPrevented);
});
