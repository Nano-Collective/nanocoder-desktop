import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	ThreadRecoveryNotice,
	type ThreadRecoveryNoticeProps,
} from '@/renderer/thread-recovery-notice';
import type {ThreadInfo} from '@/shared/ipc';
import {REPLAY_MISSING_REASON} from '@/shared/thread-replay';

const thread: ThreadInfo = {
	id: '11111111-1111-4111-8111-111111111111',
	projectId: '22222222-2222-4222-8222-222222222222',
	nanocoderSessionId: 'saved-session',
	title: '<script>manual fixture</script>',
	archiveState: 'active',
	runState: 'view-only',
	mode: 'normal',
	sessionCwd: '/fixture',
	lastActivityAt: '2026-01-02T00:00:00.000Z',
	viewOnlyReason: REPLAY_MISSING_REASON,
};
const props: ThreadRecoveryNoticeProps = {
	thread,
	projectName: 'tide',
	pending: false,
	onRetry() {},
	onNew() {},
	onRemove() {},
};
const render = (next = props) =>
	renderToStaticMarkup(createElement(ThreadRecoveryNotice, next));

test('pending recovery actions are disabled with a visible reason and native button semantics', t => {
	for (const runState of ['view-only', 'failed'] as const) {
		const html = render({
			...props,
			thread: {...thread, runState},
			pending: true,
		});
		t.true(html.includes('waiting for the thread request or native dialog'));
		const buttons = html.match(/<button[^>]*>/g) ?? [];
		t.is(buttons.length, runState === 'view-only' ? 3 : 1);
		t.true(buttons.every(button => button.includes('disabled=""')));
		t.true(buttons.every(button => button.includes('type="button"')));
		t.false(html.includes('tabindex="-1"'));
	}
});
