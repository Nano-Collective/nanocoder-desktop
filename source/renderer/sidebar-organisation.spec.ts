import test from 'ava';
import {
	autoCandidates,
	organiseThread,
	readOrganisation,
	reconcileMarks,
	recordThreadState,
	type SidebarMark,
} from '@/renderer/sidebar-organisation';
import type {ThreadInfo} from '@/shared/ipc';

const thread: ThreadInfo = {
	id: 'one',
	projectId: 'tide',
	title: 'Export rows',
	nanocoderSessionId: 'session',
	archiveState: 'active',
	runState: 'ready',
	lastActivityAt: '2026-12-01T12:00:00Z',
	sessionCwd: '/fixture/tide',
	mode: 'normal',
	viewOnlyReason: null,
};
const now = Date.parse('2026-12-10T12:00:00Z');
const rule = {enabled: true, days: 7, excluded: []};
const quiet = {activity: thread.lastActivityAt};
const row = (mark: SidebarMark = {}, patch: Partial<ThreadInfo> = {}) =>
	organiseThread({...thread, ...patch}, mark, now, false, false, false);

test('only a finished turn earns a completed dot, not idle or resumed sessions', t => {
	const idle = readOrganisation(null);
	const run = recordThreadState(idle, {...thread, runState: 'running'});
	const finished = recordThreadState(run, thread);
	const restarted = readOrganisation(JSON.stringify(run));
	t.is(
		row(recordThreadState(restarted, thread).marks.one).indicator,
		undefined,
	);
	const saved = readOrganisation(JSON.stringify(finished));
	t.is(recordThreadState(idle, thread), idle);
	t.is(row().indicator, undefined);
	t.is(row(saved.marks.one).indicator, 'completed');
	t.is(
		row(saved.marks.one, {lastActivityAt: new Date(now).toISOString()})
			.indicator,
		undefined,
	);
	for (const runState of ['running', 'waiting-approval', 'failed'] as const)
		t.is(row(saved.marks.one, {runState}).indicator, runState);
	for (const runState of ['failed', 'interrupted'] as const) {
		const stopped = recordThreadState(run, {...thread, runState});
		t.is(
			row(recordThreadState(stopped, thread).marks.one).indicator,
			undefined,
		);
	}
});

test('CHAT-22 a background result stays unread until selected, even after reload', t => {
	const initial = readOrganisation(null);
	const list = (runState: ThreadInfo['runState']) =>
		new Map([[thread.projectId, [{...thread, runState}]]]);
	const running = reconcileMarks(initial, list('running'), thread.id, now);
	const finished = reconcileMarks(
		readOrganisation(JSON.stringify(running)),
		list('ready'),
		'other',
		now,
	);
	t.true(finished.marks.one.unread);
	t.false(
		reconcileMarks(finished, list('ready'), thread.id, now).marks.one.unread,
	);
	const snoozed = {...initial, marks: {one: {quiet: {...quiet, until: now}}}};
	const awake = reconcileMarks(snoozed, list('ready'), 'other', now);
	t.is(awake.marks.one.quiet, undefined);
	t.deepEqual(autoCandidates([row(awake.marks.one)], rule, now), []);
});

test('CHAT-03 sidebar organisation never overrides live work, selection or retention', t => {
	t.is(row({quiet}).section, 'Settled');
	t.is(row({quiet: {...quiet, until: now + 1}}).section, 'Snoozed');
	t.is(row({quiet: {...quiet, until: now}}).section, 'Active');
	t.is(
		row({quiet}, {lastActivityAt: new Date(now).toISOString()}).section,
		'Active',
	);
	t.is(row({quiet, pinned: true}).section, 'Pinned');
	t.is(row({quiet, unread: true}).section, 'Active');
	t.is(row({quiet}, {hasUnsentWork: true}).section, 'Active');
	for (const runState of [
		'running',
		'waiting-approval',
		'interrupted',
		'failed',
		'view-only',
		'new',
	] as const) {
		const item = row({quiet}, {runState});
		t.false(item.canSettle);
		t.is(item.section, runState === 'running' ? 'Working' : 'Active');
	}
	for (const flags of [
		[true, false, false],
		[false, true, false],
		[false, false, true],
	] as const) {
		const item = organiseThread(
			thread,
			{quiet},
			now,
			flags[0],
			flags[1],
			flags[2],
		);
		t.is(item.section, 'Active');
		t.false(item.canSettle);
	}
});

test('CHAT-03 a preview and the scheduled pass share the same guarded age and scope', t => {
	const rows = [
		row(),
		row({never: true}),
		row({pinned: true}),
		row({unread: true}),
		row({resumed: now}),
		row({quiet}),
		row({}, {archiveState: 'archived'}),
		row({}, {lastActivityAt: 'invalid'}),
		row({}, {hasUnsentWork: true}),
	];
	t.deepEqual(autoCandidates(rows, rule, now), [rows[0]]);
	t.deepEqual(autoCandidates(rows, {...rule, days: 9}, now), []);
	t.deepEqual(autoCandidates(rows, {...rule, excluded: ['tide']}, now), []);
	t.deepEqual(autoCandidates(rows, {...rule, enabled: false}, now), []);
});

test('CHAT-03 invalid persisted preferences cannot silently turn on Auto-settle', t => {
	for (const raw of [
		'{',
		'',
		...[0, 91, 2.5, '7'].map(days =>
			JSON.stringify({rule: {...rule, days}, marks: {}}),
		),
	]) {
		t.deepEqual(readOrganisation(raw).rule, {...rule, enabled: false});
	}
	t.deepEqual(
		readOrganisation(
			JSON.stringify({rule, marks: {one: {quiet, pinned: false}}}),
		).marks.one?.quiet,
		quiet,
	);
});
