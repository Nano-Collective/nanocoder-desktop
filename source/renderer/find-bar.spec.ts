import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {FindBar, type FindBarProps} from '@/renderer/find-bar';

const props: FindBarProps = {
	open: true,
	query: 'api',
	activeIndex: 1,
	total: 3,
	scopeLabel: 'open diff',
	hostLabel: 'find in unstaged changes in api.ts',
	inputRef: {current: null},
	onQueryChange() {},
	onNext() {},
	onPrevious() {},
	onClose() {},
};

function render(change: Partial<FindBarProps> = {}): string {
	return renderToStaticMarkup(createElement(FindBar, {...props, ...change}));
}

test('a host label is escaped, so a file name cannot break the markup', t => {
	const html = render({hostLabel: "find in Bob's <notes> & co.md"});
	t.true(
		html.includes('aria-label="find in Bob&#x27;s &lt;notes&gt; &amp; co.md"'),
	);
	t.false(html.includes('<notes>'));
});
