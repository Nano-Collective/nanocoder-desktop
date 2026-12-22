import test from 'ava';
import {deleteHistoryDialog} from '@/main/threads/delete-history-consent';

test('delete-history confirmation hides the internal standalone directory path and keeps cancel default (CHAT-14 DEC-62)', t => {
	const dialog = deleteHistoryDialog({
		project: {
			displayName: 'Standalone',
			canonicalRoot: '/user-data/standalone',
			scope: 'standalone',
		},
		thread: {title: 'standalone check'},
	});
	t.is(dialog.type, 'warning');
	t.true(dialog.detail?.includes('standalone check · Standalone'));
	t.true(dialog.detail?.includes('Standalone (no project folder)'));
	t.false(dialog.detail?.includes('/user-data/standalone'));
	t.deepEqual(dialog.buttons, ['delete chat history', 'cancel']);
	t.is(dialog.defaultId, 1);
	t.is(dialog.cancelId, 1);
	t.true(dialog.noLink);
});
