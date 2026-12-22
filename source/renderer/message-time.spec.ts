import test from 'ava';
import {dayLabel, dayName} from '@/renderer/message-time';

const local = (day: number, hour: number, minute: number) =>
	new Date(2026, 9, day, hour, minute).getTime();

test('day labels name today, yesterday and older days in lowercase (A2)', t => {
	const now = local(31, 12, 0);
	t.is(dayName(local(31, 0, 1), now), 'today');
	t.is(dayName(local(30, 23, 59), now), 'yesterday');
	t.is(dayName(local(29, 9, 0), now), '29 oct');
	t.is(dayLabel(local(31, 10, 42), now), 'today · 10:42 AM');
	t.is(dayLabel(local(30, 22, 15), now), 'yesterday · 10:15 PM');
});
