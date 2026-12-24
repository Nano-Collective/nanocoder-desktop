import test from 'ava';
import {
	nextSidebarStep,
	parseSidebarMode,
	parseSidebarTransparency,
	type SidebarStep,
	sidebarLayout,
} from './sidebar-layout';

test('the sidebar adapts to the window without overwriting an explicit preference', t => {
	t.is(sidebarLayout(1400, 'auto', false), 'expanded');
	t.is(sidebarLayout(1023, 'auto', false), 'compact');
	t.is(sidebarLayout(900, 'expanded', false), 'expanded');
	t.is(sidebarLayout(1400, 'compact', false), 'compact');
	t.is(sidebarLayout(1400, 'compact', false, 'hidden'), 'hidden');
	t.is(sidebarLayout(1400, 'auto', false, 'hidden'), 'hidden');
	t.is(parseSidebarMode('hidden'), 'auto');
	t.is(parseSidebarMode('invalid'), 'auto');
	t.is(parseSidebarMode('compact'), 'compact');
});
test('small windows borrow the sidebar as a temporary drawer', t => {
	for (const mode of ['expanded', 'compact'] as const) {
		t.is(sidebarLayout(767, mode, false), 'hidden');
		t.is(sidebarLayout(767, mode, true, 'hidden'), 'drawer');
		t.is(sidebarLayout(1400, mode, true), mode);
	}
});

test('sidebar transparency restores whole percentages or the original tint', t => {
	for (const value of [null, '', ' ', '-1', '101', '20%', '1.5', 'foo']) {
		t.is(parseSidebarTransparency(value), 12);
	}
	for (const level of [0, 1, 42, 100]) {
		t.is(parseSidebarTransparency(String(level)), level);
	}
});

test('UI-12 the same compact rail can lead to hidden or full', t => {
	let step: SidebarStep = 'default';
	for (const expected of [
		'compact',
		'hidden',
		'compact',
		'expanded',
		'compact',
	]) {
		step = nextSidebarStep(1400, 'auto', step, true);
		t.is(sidebarLayout(1400, 'auto', false, step), expected);
	}
	t.is(nextSidebarStep(940, 'auto', 'default', true), 'hidden');
	t.is(nextSidebarStep(940, 'auto', 'returning', true), 'expanded');
});
test('UI-12 disabling compact skips both visits even with a saved compact layout', t => {
	for (const mode of ['compact', 'auto', 'expanded'] as const) {
		t.is(sidebarLayout(900, mode, false, 'default', false), 'expanded');
		t.is(nextSidebarStep(900, mode, 'default', false), 'hidden');
		t.is(nextSidebarStep(900, mode, 'hidden', false), 'default');
		t.is(sidebarLayout(680, mode, true, 'hidden', false), 'drawer');
	}
});
