import test from 'ava';
import {mirrorStyles, touchesStyle} from '@/renderer/terminal-styles';

class Sheet {
	text = '';
	writes = 0;
	replaceSync(text: string) {
		this.text = text;
		this.writes += 1;
	}
}

function setup(initial: Array<{textContent: string | null}> = []) {
	const styles = [...initial];
	const other = new Sheet();
	let adopted = [other] as Sheet[];
	const host = {
		styles: () => styles,
		assignments: 0,
		get adopted() {
			return adopted;
		},
		set adopted(sheets: Sheet[]) {
			host.assignments += 1;
			adopted = sheets;
		},
		createSheet: () => new Sheet(),
		onChange: undefined as (() => void) | undefined,
		stopped: false,
		watch(onChange: () => void) {
			host.onChange = onChange;
			return () => {
				host.stopped = true;
			};
		},
	};
	return {host, styles, other};
}

test('an empty style element mirrors as an empty sheet', t => {
	const {host} = setup([{textContent: null}]);
	mirrorStyles(host);
	t.is(host.adopted[1].text, '');
});

test('only changes that involve a style element are worth re-reading', t => {
	const style = {nodeName: 'STYLE'};
	const row = {nodeName: 'DIV', parentNode: {nodeName: 'DIV'}};
	const none: never[] = [];
	t.false(
		touchesStyle({
			target: row,
			addedNodes: [{nodeName: 'SPAN'}],
			removedNodes: none,
		}),
	);
	t.true(touchesStyle({target: style, addedNodes: none, removedNodes: none}));
	t.true(
		touchesStyle({
			target: {nodeName: '#text', parentNode: style},
			addedNodes: none,
			removedNodes: none,
		}),
	);
	t.true(touchesStyle({target: row, addedNodes: [style], removedNodes: none}));
	t.true(touchesStyle({target: row, addedNodes: none, removedNodes: [style]}));
});
