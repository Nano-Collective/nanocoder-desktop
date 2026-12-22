import test from 'ava';
import {
	createAnnouncementHost,
	createStreamAnnouncer,
} from '@/renderer/stream-announcements';
import type {Transcript, TranscriptItem} from '@/renderer/transcript';

const user: TranscriptItem = {kind: 'user', text: 'fixture question'};
const answer = (text: string): TranscriptItem => ({kind: 'agent', text});
const transcript = (items: TranscriptItem[] = [user]): Transcript => ({
	items,
	permissions: [],
});

function fixture(autoDeliver = true) {
	let now = 0;
	let nextId = 0;
	const timers = new Map<number, {at: number; callback(): void}>();
	const messages: string[] = [];
	const announcer = createStreamAnnouncer(
		{
			schedule(callback, delay) {
				const id = ++nextId;
				timers.set(id, {at: now + delay, callback});
				return () => {
					timers.delete(id);
				};
			},
		},
		text => {
			messages.push(text);
			if (autoDeliver) announcer.delivered();
		},
	);
	return {
		announcer,
		messages,
		timers,
		advance(milliseconds: number) {
			const end = now + milliseconds;
			for (;;) {
				const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
				if (!next || next[1].at > end) break;
				now = next[1].at;
				timers.delete(next[0]);
				next[1].callback();
			}
			now = end;
		},
	};
}

test('A11Y-04 withdrawn waiting text is cleared before the node moves to the modal approval-count owner', t => {
	let owner = 'normal';
	const events: string[] = [];
	const frames: Array<() => void> = [];
	const host = createAnnouncementHost({
		place() {
			if (owner === 'modal') return false;
			owner = 'modal';
			events.push('move:modal');
			return true;
		},
		write(text) {
			events.push(`write:${owner}:${text}`);
		},
		frame(callback) {
			frames.push(callback);
			return () => {};
		},
		delivered() {},
	});
	host.publish('');
	host.move();
	t.deepEqual(events, ['write:normal:', 'move:modal']);
	t.is(frames.length, 0);
	host.dispose();
});

test('A11Y-05 the 160-character preview does not split Unicode surrogate pairs', t => {
	const f = fixture();
	const character = String.fromCodePoint(0x1d465);
	f.announcer.update({transcript: transcript(), running: true});
	f.announcer.update({
		transcript: transcript([user, answer(character.repeat(300))]),
		running: false,
		outcome: 'completed',
	});
	f.advance(1000);
	t.is(
		f.messages[1],
		`turn completed. response finished: ${character.repeat(159)}…`,
	);
});

test('A11Y-05 the last batch of text joins an undelivered completion for this turn only', t => {
	const f = fixture();
	f.announcer.update({transcript: transcript(), running: true});
	f.announcer.update({
		transcript: transcript(),
		running: false,
		outcome: 'completed',
	});
	f.announcer.update({
		transcript: transcript([user, answer('Final batch.')]),
		running: false,
		outcome: 'completed',
	});
	f.advance(3000);
	t.deepEqual(f.messages, [
		'turn started',
		'turn completed. response finished: Final batch.',
	]);
});
test('A11Y-05 a later turn cannot supply the previous completion with text', t => {
	const f = fixture();
	f.announcer.update({transcript: transcript(), running: true});
	f.announcer.update({
		transcript: transcript(),
		running: false,
		outcome: 'completed',
	});
	f.announcer.update({
		transcript: transcript([user, user, answer('Another turn')]),
		running: false,
		outcome: 'completed',
	});
	f.advance(3000);
	t.deepEqual(f.messages, ['turn started', 'turn completed']);
});
