import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	SessionImportList,
	type SessionImportListProps,
} from '@/renderer/session-import-list';

const props: SessionImportListProps = {
	projectId: 'project-a',
	active: true,
	sessions: [
		{
			id: 'saved-session',
			title: '<script>saved title</script>',
			sessionCwd: '/fixture',
			lastActivityAt: '2026-10-29T12:00:00.000Z',
		},
	],
	loading: false,
	importing: null,
	error: null,
	onRefresh: async () => true,
	onImport: async () => true,
};
const render = (next = props) =>
	renderToStaticMarkup(createElement(SessionImportList, next));

test('ACP-18 import list disables every native action with a visible reason during loading, import or project work', t => {
	for (const patch of [
		{loading: true},
		{importing: 'saved-session'},
		{disabledReason: 'stop the project turn before importing'},
	]) {
		const html = render({...props, ...patch});
		const buttons = html.match(/<button[^>]*>/g) ?? [];
		t.is(buttons.length, 2);
		t.true(buttons.every(button => button.includes('disabled=""')));
		t.true(buttons.every(button => button.includes('type="button"')));
		t.true(html.includes('role="status"'));
	}
});
