import test from 'ava';
import {retentionWarnings} from '@/main/threads/retention';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-11-12T12:00:00.000Z');
const row = (title: string, idleDays: number, id = title) => ({
	projectId: 'project',
	threadId: id,
	title,
	lastActivityAt: new Date(now.getTime() - idleDays * DAY).toISOString(),
});

test('CHAT-23 a thread past the limit is still listed, with no days left, since Nanocoder may not have deleted it yet', t => {
	const [item] = retentionWarnings(
		[row('old', 45)],
		{days: 30, maxSessions: 100},
		true,
		now,
	).threads;
	t.is(item.daysLeft, 0);
	t.is(item.idleDays, 45);
});
