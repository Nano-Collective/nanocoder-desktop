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

test('a closed overlay provider renders no dialog content and never asks for one', t => {
	let requested = 0;
	const html = renderToStaticMarkup(
		createElement(OverlayProvider, {
			actions: [],
			renderDialog() {
				requested++;
				return null;
			},
			children: null,
		}),
	);
	t.is(requested, 0);
	t.false(html.includes('dialog-shell'));
	t.false(html.includes('palette-search'));
	t.false(html.includes('shortcut-list'));
	t.false(/<dialog[^>]* open/.test(html));
});

test('a closed overlay provider does not build palette results', t => {
	let reads = 0;
	const action = {
		id: 'probe',
		get label() {
			reads++;
			return 'probe';
		},
		icon: 'search' as const,
		run() {},
	};
	renderToStaticMarkup(
		createElement(OverlayProvider, {
			actions: [action],
			renderDialog: () => null,
			children: null,
		}),
	);
	t.is(reads, 0);
});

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

test('a busy dialog refuses replacement and close and keeps its request', t => {
	const {controller, calls} = rules(['diagnostics']);
	t.true(controller.open('diagnostics'));
	t.false(controller.open('palette'));
	t.is(controller.current(), 'diagnostics');
	t.false(controller.close());
	t.is(controller.current(), 'diagnostics');
	t.deepEqual(calls, []);
});

test('an idle dialog reports onClosed when it is replaced or closed', t => {
	const {controller, calls} = rules();
	t.true(controller.open('diagnostics'));
	t.true(controller.open('palette'));
	t.is(controller.current(), 'palette');
	t.deepEqual(calls, ['closed:diagnostics']);
	t.true(controller.open('palette'));
	t.deepEqual(calls, ['closed:diagnostics']);
	t.true(controller.close());
	t.is(controller.current(), null);
	t.deepEqual(calls, ['closed:diagnostics', 'hide', 'closed:palette']);
});

test('closeIf closes the named request without asking canClose', t => {
	const {controller, calls} = rules(['diagnostics']);
	t.true(controller.open('diagnostics'));
	t.false(controller.closeIf('palette'));
	t.is(controller.current(), 'diagnostics');
	t.true(controller.closeIf('diagnostics'));
	t.is(controller.current(), null);
	t.deepEqual(calls, ['hide', 'closed:diagnostics']);
});

test('#204 a dialog opened over another returns to it when it closes', t => {
	const {controller, calls} = rules();
	t.true(controller.open('runtime'));
	t.true(controller.open('capabilities', 'runtime'));
	t.is(controller.current(), 'capabilities');
	t.is(controller.returnTo(), 'runtime');
	t.true(controller.close());
	t.is(controller.current(), 'runtime');
	t.is(controller.returnTo(), null);
	t.deepEqual(calls, ['closed:runtime', 'closed:capabilities']);
	t.true(controller.close());
	t.is(controller.current(), null);
	t.deepEqual(calls, [
		'closed:runtime',
		'closed:capabilities',
		'hide',
		'closed:runtime',
	]);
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

test('#204 a late open over a dialog that is no longer open is refused, and a later replacement leaves a plain close', t => {
	const stale = rules();
	t.true(stale.controller.open('palette'));
	t.false(stale.controller.open('diagnostics', 'settings'));
	t.is(stale.controller.current(), 'palette');
	t.deepEqual(stale.calls, []);
	t.true(stale.controller.close());
	t.false(stale.controller.open('diagnostics', 'palette'));
	t.is(stale.controller.current(), null);

	const replaced = rules();
	t.true(replaced.controller.open('settings'));
	t.true(replaced.controller.open('capabilities', 'settings'));
	t.true(replaced.controller.open('palette'));
	t.is(replaced.controller.returnTo(), null);
	t.true(replaced.controller.close());
	t.is(replaced.controller.current(), null);
});

test('#204 a late open over Settings is refused once another dialog covers it, and Settings stays underneath', t => {
	const {controller, calls} = rules();
	t.true(controller.open('settings'));
	t.true(controller.open('capabilities', 'settings'));
	t.false(controller.open('diagnostics', 'settings'));
	t.is(controller.current(), 'capabilities');
	t.is(controller.returnTo(), 'settings');
	t.true(controller.close());
	t.is(controller.current(), 'settings');
	t.deepEqual(calls, ['closed:settings', 'closed:capabilities']);
});

test('a late open from the workspace is refused once a dialog has opened since', t => {
	const {controller} = rules();
	t.true(controller.open('settings'));
	t.false(controller.open('diagnostics', null));
	t.is(controller.current(), 'settings');
	t.true(controller.close());
	t.true(controller.open('diagnostics', null));
	t.is(controller.returnTo(), null);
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
