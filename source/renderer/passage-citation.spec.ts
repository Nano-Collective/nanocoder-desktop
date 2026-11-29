import test from 'ava';
import {
	CITE_IGNORE_SELECTOR,
	CITE_ROW_ATTR,
	citationChipLabel,
	type ElementLike,
	type NodeLike,
	resolveAssistantSelection,
	type SelectionLike,
	validateCitationDraft,
} from '@/renderer/passage-citation';

// closest() checks the element itself and then its ancestors, as the DOM does.
// Supports a tag, .class, [attr] and [attr="value"], which is all the module uses.
class FakeElement implements ElementLike {
	constructor(
		readonly tag: string,
		private readonly attributes: Record<string, string>,
		readonly parentElement: FakeElement | null,
	) {}

	getAttribute(name: string): string | null {
		return this.attributes[name] ?? null;
	}

	closest(selectors: string): FakeElement | null {
		for (let node: FakeElement | null = this; node; node = node.parentElement) {
			if (node.matches(selectors)) return node;
		}
		return null;
	}

	private matches(selectors: string): boolean {
		return selectors
			.split(',')
			.some(selector => matchesSimple(this, selector.trim()));
	}
}

// Text nodes have no closest(), as in the DOM.
class FakeText implements NodeLike {
	constructor(readonly parentElement: FakeElement | null) {}
}

function matchesSimple(element: FakeElement, selector: string): boolean {
	const attribute = /^\[([\w-]+)(?:="([^"]*)")?\]$/u.exec(selector);
	if (attribute) {
		const value = element.getAttribute(attribute[1]);
		return attribute[2] === undefined ? value !== null : value === attribute[2];
	}
	if (selector.startsWith('.')) {
		return (element.getAttribute('class') ?? '')
			.split(' ')
			.includes(selector.slice(1));
	}
	return element.tag === selector;
}

function el(
	tag: string,
	attributes: Record<string, string> = {},
	parent: FakeElement | null = null,
): FakeElement {
	return new FakeElement(tag, attributes, parent);
}

function selecting(
	text: string,
	start: NodeLike,
	end: NodeLike = start,
): SelectionLike {
	const range = {startContainer: start, endContainer: end};
	return {
		rangeCount: 1,
		isCollapsed: false,
		toString: () => text,
		getRangeAt: () => range,
	};
}

// Two assistant rows, with the composer outside them.
function conversation() {
	const main = el('main');
	const list = el('section', {}, main);
	const first = el('article', {[CITE_ROW_ATTR]: 'row-1'}, list);
	const second = el('article', {[CITE_ROW_ATTR]: 'row-2'}, list);
	const firstBody = el('p', {}, first);
	return {
		first,
		firstBody,
		firstEmphasis: el('em', {}, firstBody),
		secondBody: el('p', {}, second),
		composer: el('textarea', {'data-composer-input': 'true'}, main),
	};
}

test('the row attribute and the ignore list keep the names the transcript uses', t => {
	t.is(CITE_ROW_ATTR, 'data-cite-row-key');
	t.is(
		CITE_IGNORE_SELECTOR,
		'.stream-message-actions, .stream-reported, .stream-code-copy, .stream-copy, .stream-local-link, button, a, input, textarea, select, summary, [role="button"]',
	);
});

test('no selection, a collapsed caret or several ranges cites nothing', t => {
	const selection = selecting('reply', new FakeText(conversation().firstBody));
	t.is(resolveAssistantSelection(null, 100), null);
	t.is(resolveAssistantSelection({...selection, isCollapsed: true}, 100), null);
	t.is(resolveAssistantSelection({...selection, rangeCount: 0}, 100), null);
	t.is(resolveAssistantSelection({...selection, rangeCount: 2}, 100), null);
});

test('a selection of only spaces or line breaks cites nothing', t => {
	const body = new FakeText(conversation().firstBody);
	t.is(resolveAssistantSelection(selecting(' \n\t ', body), 100), null);
	t.is(resolveAssistantSelection(selecting('', body), 100), null);
});

test('a passage inside one assistant row returns that row key and the quote', t => {
	const body = new FakeText(conversation().firstBody);
	t.deepEqual(resolveAssistantSelection(selecting('the passage', body), 100), {
		rowKey: 'row-1',
		quote: 'the passage',
		overLimit: false,
	});
});

test('endpoints on elements, and nested inside the row, resolve to that row', t => {
	const {firstBody, firstEmphasis} = conversation();
	const nested = new FakeText(firstEmphasis);
	t.deepEqual(
		resolveAssistantSelection(selecting('a', firstBody, nested), 100),
		{
			rowKey: 'row-1',
			quote: 'a',
			overLimit: false,
		},
	);
	t.deepEqual(
		resolveAssistantSelection(selecting('a', nested, firstBody), 100),
		{
			rowKey: 'row-1',
			quote: 'a',
			overLimit: false,
		},
	);
});

test('a passage that runs from one assistant row into another is refused', t => {
	const {firstBody, secondBody} = conversation();
	const first = new FakeText(firstBody);
	const second = new FakeText(secondBody);
	t.is(resolveAssistantSelection(selecting('x', first, second), 100), null);
	t.is(resolveAssistantSelection(selecting('x', second, first), 100), null);
});

test('an endpoint outside every assistant row is refused', t => {
	const {composer, firstBody} = conversation();
	const inRow = new FakeText(firstBody);
	const outside = new FakeText(composer);
	t.is(resolveAssistantSelection(selecting('draft', outside), 100), null);
	t.is(resolveAssistantSelection(selecting('x', inRow, outside), 100), null);
	t.is(resolveAssistantSelection(selecting('x', outside, inRow), 100), null);
});

for (const className of [
	'stream-message-actions',
	'stream-reported',
	'stream-code-copy',
	'stream-copy',
	'stream-local-link',
]) {
	test(`a passage that starts or ends in .${className} is refused`, t => {
		const {first, firstBody} = conversation();
		const control = el('span', {class: className}, first);
		const body = new FakeText(firstBody);
		const inside = new FakeText(control);
		t.is(resolveAssistantSelection(selecting('x', body, inside), 100), null);
		t.is(resolveAssistantSelection(selecting('x', inside, body), 100), null);
		t.is(resolveAssistantSelection(selecting('x', body, control), 100), null);
	});
}

test('selections inside interactive controls or spanning across them are refused', t => {
	const {first, firstBody} = conversation();
	const button = el('button', {}, first);
	const link = el('a', {}, first);
	const roleButton = el('span', {role: 'button'}, first);
	const body = new FakeText(firstBody);
	t.is(
		resolveAssistantSelection(selecting('click', new FakeText(button)), 100),
		null,
	);
	t.is(
		resolveAssistantSelection(
			selecting('http://127.0.0.1', new FakeText(link)),
			100,
		),
		null,
	);
	t.is(
		resolveAssistantSelection(selecting('open', new FakeText(roleButton)), 100),
		null,
	);
	// Endpoints in plain text, but interior intersects a button descendant.
	const rowWithButton = Object.assign(first, {
		querySelectorAll: () => [button],
	});
	const spanning: SelectionLike = {
		rangeCount: 1,
		isCollapsed: false,
		toString: () => 'before copy after',
		getRangeAt: () => ({
			startContainer: body,
			endContainer: new FakeText(el('p', {}, rowWithButton)),
			intersectsNode: node => node === button,
		}),
	};
	t.is(resolveAssistantSelection(spanning, 100), null);
});

test('multiline citation comments are refused by validateCitationDraft', t => {
	t.is(
		validateCitationDraft({
			quote: 'valid quote',
			comment: 'line one\nline two',
			existingCount: 0,
			maxQuoteLength: 100,
			maxCommentLength: 100,
			maxCitations: 10,
		}),
		'comment must be a single line',
	);
});

test('a row with an empty key cannot be cited', t => {
	const row = el('article', {[CITE_ROW_ATTR]: ''}, el('section'));
	t.is(resolveAssistantSelection(selecting('x', new FakeText(row)), 100), null);
});

test('a quote over the limit is marked but never cut, and one at the limit is not', t => {
	const body = new FakeText(conversation().firstBody);
	const quote = 'abcdefghij';
	t.deepEqual(resolveAssistantSelection(selecting(quote, body), 9), {
		rowKey: 'row-1',
		quote,
		overLimit: true,
	});
	t.deepEqual(resolveAssistantSelection(selecting(quote, body), 10), {
		rowKey: 'row-1',
		quote,
		overLimit: false,
	});
});

test('the quote keeps the selected text exactly, spaces and line breaks included', t => {
	const body = new FakeText(conversation().firstBody);
	const quote = '  first line\nsecond line  ';
	t.is(resolveAssistantSelection(selecting(quote, body), 100)?.quote, quote);
});

const draft = {
	quote: 'a passage',
	existingCount: 0,
	maxQuoteLength: 100,
	maxCommentLength: 50,
	maxCitations: 3,
};

test('a draft inside every limit has no refusal', t => {
	t.is(validateCitationDraft(draft), null);
	t.is(validateCitationDraft({...draft, comment: 'why it matters'}), null);
	t.is(validateCitationDraft({...draft, comment: ''}), null);
});

test('a blank quote is refused, and it comes before the other limits', t => {
	t.is(
		validateCitationDraft({...draft, quote: ''}),
		'select some text to cite',
	);
	t.is(
		validateCitationDraft({...draft, quote: ' \n\t '}),
		'select some text to cite',
	);
	t.is(
		validateCitationDraft({...draft, quote: '', existingCount: 3}),
		'select some text to cite',
	);
});

test('a quote over its limit is refused, and one at the limit is accepted', t => {
	t.is(
		validateCitationDraft({...draft, quote: 'x'.repeat(101)}),
		'passage is over 100 characters · select less to cite',
	);
	t.is(validateCitationDraft({...draft, quote: 'x'.repeat(100)}), null);
});

test('limit numbers are grouped in the refusal', t => {
	t.is(
		validateCitationDraft({
			...draft,
			quote: 'x'.repeat(4001),
			maxQuoteLength: 4000,
		}),
		'passage is over 4,000 characters · select less to cite',
	);
});

test('a comment over its limit is refused, and one at the limit is accepted', t => {
	t.is(
		validateCitationDraft({...draft, comment: 'y'.repeat(51)}),
		'comment is over 50 characters · shorten it',
	);
	t.is(validateCitationDraft({...draft, comment: 'y'.repeat(50)}), null);
});

test('a draft at the citation limit refuses another citation', t => {
	t.is(validateCitationDraft({...draft, existingCount: 2}), null);
	t.is(
		validateCitationDraft({...draft, existingCount: 3}),
		'citation limit reached: 3 per draft',
	);
	t.is(
		validateCitationDraft({...draft, existingCount: 4}),
		'citation limit reached: 3 per draft',
	);
});

test('refusal copy is lowercase with no full stop, as the composer copy is', t => {
	const reasons = [
		validateCitationDraft({...draft, quote: ''}),
		validateCitationDraft({...draft, quote: 'x'.repeat(101)}),
		validateCitationDraft({...draft, comment: 'y'.repeat(51)}),
		validateCitationDraft({...draft, existingCount: 3}),
	].filter((reason): reason is string => reason !== null);
	t.is(reasons.length, 4);
	for (const reason of reasons) {
		t.is(reason, reason.toLowerCase());
		t.false(reason.endsWith('.'));
	}
});

test('the chip shows the quote in curly quotes after a cite prefix', t => {
	t.is(citationChipLabel('hello world'), 'cite: “hello world”');
});

test('the chip collapses spaces and line breaks into one line', t => {
	t.is(citationChipLabel('  one\n\ntwo\tthree  '), 'cite: “one two three”');
});

test('a comment follows the quote after a middle dot, on the same line', t => {
	t.is(
		citationChipLabel('hello', 'why this\nmatters'),
		'cite: “hello” · why this matters',
	);
});

test('a missing or blank comment adds nothing to the chip', t => {
	t.is(citationChipLabel('hello', undefined), 'cite: “hello”');
	t.is(citationChipLabel('hello', ''), 'cite: “hello”');
	t.is(citationChipLabel('hello', ' \n '), 'cite: “hello”');
});

test('a quote of exactly 60 characters is shown in full', t => {
	t.is(citationChipLabel('a'.repeat(60)), `cite: “${'a'.repeat(60)}”`);
});

test('a long quote is cut in the chip to 60 characters, with an ellipsis', t => {
	t.is(citationChipLabel('a'.repeat(100)), `cite: “${'a'.repeat(59)}…”`);
});

test('a cut quote does not end in a space before the ellipsis', t => {
	t.is(
		citationChipLabel(`${'a'.repeat(58)} ${'b'.repeat(40)}`),
		`cite: “${'a'.repeat(58)}…”`,
	);
});

test('a long comment is cut in the chip to 40 characters, with an ellipsis', t => {
	t.is(
		citationChipLabel('hi', 'b'.repeat(60)),
		`cite: “hi” · ${'b'.repeat(39)}…`,
	);
});

test('the chip never splits an emoji when it cuts the quote', t => {
	// Each emoji is two UTF-16 code units; the preview counts characters.
	t.is(citationChipLabel('🙂'.repeat(100)), `cite: “${'🙂'.repeat(59)}…”`);
});
