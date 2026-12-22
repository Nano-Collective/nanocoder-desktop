import test from 'ava';
import {
	closeTab,
	openTab,
	projectTabMemoryLimit,
	switchProjectTabs,
	type TabState,
} from '@/renderer/workbench-tabs';

test('UI-12 the limit leaves all existing tabs untouched and permits switching', t => {
	let state: TabState = {tabs: [], active: null};
	for (let i = 0; i < 8; i++) state = openTab(state, `chat:${i}`);
	t.is(openTab(state, 'new'), state);
	t.is(openTab(state, 'chat:2').active, 'chat:2');
	t.is(closeTab(state, 'chat:1').active, 'chat:7');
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
