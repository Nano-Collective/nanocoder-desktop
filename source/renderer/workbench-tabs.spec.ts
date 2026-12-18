import test from 'ava';
import {
	closeTab,
	openTab,
	projectTabMemoryLimit,
	switchProjectTabs,
	type TabState,
} from '@/renderer/workbench-tabs';

test('UI-12 tabs replace the launcher, reuse tools and return to a neighbour on close', t => {
	let state: TabState = {tabs: [], active: null};
	for (const tab of ['files', 'new', 'terminal', 'new', 'files'] as const)
		state = openTab(state, tab);
	t.deepEqual(state, {active: 'files', tabs: ['files', 'terminal']});
	t.deepEqual(closeTab(state, 'files'), {
		tabs: ['terminal'],
		active: 'terminal',
	});
});
test('UI-12 the limit leaves all existing tabs untouched and permits switching', t => {
	let state: TabState = {tabs: [], active: null};
	for (let i = 0; i < 8; i++) state = openTab(state, `chat:${i}`);
	t.is(openTab(state, 'new'), state);
	t.is(openTab(state, 'chat:2').active, 'chat:2');
	t.is(closeTab(state, 'chat:1').active, 'chat:7');
});

test('BRW-04 selecting Page in the launcher allocates a fresh browser slot', async t => {
	const {nextBrowserTab} = await import('@/renderer/workbench-tabs');
	const first = openTab({tabs: [], active: null}, 'browser');
	const launcher = openTab(first, 'new');
	const second = openTab(launcher, nextBrowserTab(launcher.tabs));
	t.deepEqual(second.tabs, ['browser', 'browser:2']);
	t.is(closeTab(second, 'browser:2').active, 'browser');
	t.is(nextBrowserTab(closeTab(second, 'browser').tabs), 'browser');
});

test('UI-12 switching projects remembers each project built-in tabs and active tab in memory', t => {
	const tideState: TabState = {
		tabs: ['files', 'review', 'terminal'],
		active: 'files',
	};
	const toKite = switchProjectTabs(new Map(), 'tide', 'kite', tideState);
	t.deepEqual(toKite.state, {tabs: ['files'], active: 'files'});

	const kiteEdited = openTab(toKite.state, 'browser');
	const backToTide = switchProjectTabs(
		toKite.remembered,
		'kite',
		'tide',
		kiteEdited,
	);
	t.deepEqual(backToTide.state, tideState);

	const backToKite = switchProjectTabs(
		backToTide.remembered,
		'tide',
		'kite',
		backToTide.state,
	);
	t.deepEqual(backToKite.state, {
		tabs: ['files', 'browser'],
		active: 'browser',
	});
});

test('UI-12 switching projects drops file, side chat, launcher and extra browser tabs', t => {
	const mixed: TabState = {
		tabs: [
			'files',
			'file:README.md',
			'chat:1',
			'review',
			'browser',
			'browser:2',
			'new',
			'terminal',
		],
		active: 'file:README.md',
	};
	const toKite = switchProjectTabs(new Map(), 'tide', 'kite', mixed);
	t.deepEqual(toKite.state, {tabs: [], active: null});

	const backToTide = switchProjectTabs(
		toKite.remembered,
		'kite',
		'tide',
		openTab(toKite.state, 'browser'),
	);
	t.deepEqual(backToTide.state, {
		tabs: ['files', 'review', 'browser', 'terminal'],
		active: null,
	});
});

test('UI-12 returning to a project with a closed workbench does not carry another project active tab', t => {
	const closedTide: TabState = {tabs: [], active: null};
	const toKite = switchProjectTabs(new Map(), 'tide', 'kite', closedTide);
	const kiteOpen = openTab(toKite.state, 'review');
	const backToTide = switchProjectTabs(
		toKite.remembered,
		'kite',
		'tide',
		kiteOpen,
	);
	t.deepEqual(backToTide.state, {tabs: [], active: null});

	const toNone = switchProjectTabs(
		backToTide.remembered,
		'tide',
		null,
		openTab(backToTide.state, 'terminal'),
	);
	t.deepEqual(toNone.state, {tabs: [], active: null});
	const reopenTide = switchProjectTabs(
		toNone.remembered,
		null,
		'tide',
		toNone.state,
	);
	t.deepEqual(reopenTide.state, {tabs: ['terminal'], active: 'terminal'});
});

test('UI-12 project tab memory stays bounded by evicting the least recently used project', t => {
	let remembered = new Map<string, TabState>();
	for (let i = 0; i <= projectTabMemoryLimit; i++) {
		const switched = switchProjectTabs(
			remembered,
			`project-${i}`,
			`project-${i + 1}`,
			{tabs: ['files', 'terminal'], active: 'files'},
		);
		remembered = switched.remembered;
	}
	t.is(remembered.size, projectTabMemoryLimit);
	t.false(remembered.has('project-0'));
	t.true(remembered.has(`project-${projectTabMemoryLimit}`));
});
