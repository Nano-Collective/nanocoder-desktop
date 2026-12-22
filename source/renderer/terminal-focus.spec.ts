import test from 'ava';
import {terminalFocusLease} from '@/renderer/terminal-focus';

function fixture() {
	const target = new EventTarget();
	const owner = Object.assign(new EventTarget(), {
		body: new EventTarget(),
		activeElement: target,
	});
	return {
		owner,
		target,
		move(next: EventTarget) {
			owner.activeElement = next;
			owner.dispatchEvent(new Event('focusin'));
		},
	};
}

test('TERM-11 a disabled initiating control may lose focus to body before being removed', t => {
	const value = fixture();
	const lease = terminalFocusLease(value.owner, value.target);
	value.move(value.owner.body);
	t.true(lease.canReturn());
	lease.dispose();
});
