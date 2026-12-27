import type {SyntaxNode} from '@lezer/common';
import {classHighlighter, highlightTree} from '@lezer/highlight';
import {parser} from '@lezer/html';
import type {Element, ElementContent, Root} from 'hast';
import {CodeXml, Expand, Eye, X} from 'lucide-react';
import {decodeString} from 'micromark-util-decode-string';
import * as React from 'react';
import {CopyButton, CopyContext} from '@/renderer/copy-button';

const maxLength = 128 * 1024;
const maxDepth = 32;
const inline = new Set(
	'b strong i em u s del mark sub sup kbd code small'.split(' '),
);
const containers = new Set(
	'div section article header footer main aside'.split(' '),
);
const tableChildren = new Map([
	['table', ['caption', 'thead', 'tbody', 'tfoot', 'tr']],
	['thead', ['tr']],
	['tbody', ['tr']],
	['tfoot', ['tr']],
	['tr', ['th', 'td']],
]);
const tableParts = new Set([...tableChildren.values()].flat());
const allowed = new Set([
	...inline,
	...tableParts,
	...'p h1 h2 h3 h4 h5 h6 pre blockquote ul ol li dl dt dd details summary'.split(
		' ',
	),
	'table',
]);
const hide = new Set(
	'head title script style template noscript iframe object embed svg math form textarea'.split(
		' ',
	),
);

function closingTag(parent: Root | Element, start: number, name: string) {
	for (let i = start + 1; i < parent.children.length; i++) {
		const node = parent.children[i];
		if (
			node.type === 'raw' &&
			/^<\/(script|style)\s*>$/i.exec(node.value)?.[1].toLowerCase() === name
		)
			return i;
	}
	return -1;
}

export function htmlInMarkdown() {
	function visit(parent: Root | Element, inert: boolean) {
		const nodes: ElementContent[] = [];
		const stack: Element[] = [];
		const block =
			parent.type === 'root' ||
			parent.tagName === 'blockquote' ||
			parent.tagName === 'li';
		const unmatched = new Set<string>();
		let anchor = false;
		for (let i = 0; i < parent.children.length; i++) {
			const child = parent.children[i];
			if (child.type === 'doctype') continue;
			const out = stack.at(-1)?.children ?? nodes;
			if (child.type !== 'raw') {
				if (child.type === 'element') {
					if ((anchor || inert) && child.tagName === 'a') {
						child.tagName = 'span';
						child.properties = {};
					}
					visit(child, anchor || inert);
				}
				out.push(child);
				continue;
			}
			const tag =
				/^<(\/?)([a-z][a-z0-9-]*)(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>$/i.exec(
					child.value.trim(),
				);
			const name = tag?.[2].toLowerCase();
			if (
				(name === 'script' || name === 'style') &&
				parent.type === 'element' &&
				!tag?.[1] &&
				!child.value.endsWith('/>')
			) {
				const close = unmatched.has(name) ? -1 : closingTag(parent, i, name);
				if (close >= 0) i = close;
				else {
					unmatched.add(name);
					out.push({type: 'text', value: child.value});
				}
			} else if (name === 'a') {
				anchor = !tag?.[1] && !child.value.endsWith('/>');
			} else if (name === 'br' || (name === 'hr' && block)) {
				if (tag?.[1]) continue;
				out.push({
					type: 'element',
					tagName: name,
					properties: {},
					children: [],
				});
			} else if (name && inline.has(name)) {
				if (tag?.[1]) {
					if (stack.at(-1)?.tagName === name) stack.pop();
				} else if (stack.length < maxDepth && !child.value.endsWith('/>')) {
					const element: Element = {
						type: 'element',
						tagName: name,
						properties: {},
						children: [],
					};
					if (stack.length) out.push(element);
					else
						out.push({
							type: 'element',
							tagName: 'span',
							properties: {className: ['html-inline']},
							children: [element],
						});
					stack.push(element);
				}
			} else if (block) {
				if (tag?.[1]) continue;
				const parts = [child.value];
				while (i + 2 < parent.children.length) {
					const gap = parent.children[i + 1];
					const next = parent.children[i + 2];
					if (gap.type !== 'text' || gap.value.trim() || next.type !== 'raw')
						break;
					parts.push(next.value);
					i += 2;
				}
				if (
					parts.length === 1 &&
					(child.value.startsWith('<!--') ||
						(name && containers.has(name) && parent.children.length > 1))
				)
					continue;
				out.push({
					type: 'element',
					tagName: 'article',
					properties: {},
					children: [{type: 'text', value: parts.join('\n\n')}],
				});
			}
		}
		parent.children = nodes;
	}
	return (tree: Root) => visit(tree, false);
}

function parseHtml(source: string) {
	if (source.length > maxLength) return null;
	let count = 0;
	for (const char of source) {
		if (char === '<' && ++count > 1024) return null;
	}
	return parser.parse(source);
}

function renderHtml(source: string) {
	const tree = parseHtml(source);
	if (!tree) return null;
	let remaining = 4096;
	let visible = false;
	function children(
		parent: SyntaxNode,
		depth: number,
		context: string,
	): React.ReactNode[] | null {
		if (depth > maxDepth) return null;
		const result: React.ReactNode[] = [];
		const expected = tableChildren.get(context);
		for (let node = parent.firstChild; node; node = node.nextSibling) {
			if (--remaining < 0) return null;
			if (
				node.name === 'Text' ||
				node.name === 'EntityReference' ||
				node.name === 'CharacterReference'
			) {
				const value = source.slice(node.from, node.to);
				if (expected) {
					if (value.trim()) return null;
					continue;
				}
				visible ||= value.trim() !== '';
				result.push(node.name === 'Text' ? value : decodeString(value));
			}
			if (node.name !== 'Element') continue;
			const token = node.firstChild?.getChild('TagName');
			if (!token) continue;
			const name = source.slice(token.from, token.to).toLowerCase();
			if (hide.has(name)) continue;
			if (expected ? !expected.includes(name) : tableParts.has(name))
				return null;
			if (name === 'br' || name === 'hr') {
				result.push(React.createElement(name, {key: node.from}));
				visible = true;
				continue;
			}
			const items = children(node, depth + 1, name);
			if (!items) return null;
			if (name === 'tr' && context === 'table') {
				result.push(
					<tbody key={node.from}>
						<tr>{items}</tr>
					</tbody>,
				);
			} else if (allowed.has(name) || containers.has(name)) {
				result.push(
					React.createElement(
						containers.has(name) ? 'div' : name,
						{key: node.from},
						items,
					),
				);
			} else {
				result.push(...items);
			}
		}
		return result;
	}
	const result = children(tree.topNode, 0, '');
	return result && !visible ? [] : result;
}

export function HtmlFragment({
	source,
	streaming,
}: {
	source: string;
	streaming?: boolean;
}) {
	const content = React.useMemo(() => renderHtml(source), [source]);
	if (!content)
		return (
			<pre className="html-source">
				<code>{source}</code>
			</pre>
		);
	if (!content.length)
		return streaming ? null : (
			<span className="stream-resource">No displayable HTML</span>
		);
	return <div className="html-fragment">{content}</div>;
}

function HtmlSource({source}: {source: string}) {
	const tokens: React.ReactNode[] = [];
	let offset = 0;
	const tree = parseHtml(source);
	if (tree) {
		highlightTree(tree, classHighlighter, (from, to, className) => {
			if (tokens.length >= 4096) return;
			tokens.push(
				source.slice(offset, from),
				<span className={className} key={from}>
					{source.slice(from, to)}
				</span>,
			);
			offset = to;
		});
	}
	return (
		<pre className="html-source">
			<code>
				{tokens}
				{source.slice(offset)}
			</code>
		</pre>
	);
}

export function HtmlPanel({
	source,
	document = false,
	streaming,
}: {
	source: string;
	document?: boolean;
	streaming?: boolean;
}) {
	const [preview, setPreview] = React.useState(document);
	const copy = React.useContext(CopyContext);
	const dialog = React.useRef<HTMLDialogElement>(null);
	const [expanded, setExpanded] = React.useState(false);
	return (
		<div className="html-panel">
			<div className="html-actions">
				<span>HTML</span>
				<button
					type="button"
					aria-pressed={!preview}
					onClick={() => setPreview(false)}
				>
					<CodeXml size={14} aria-hidden="true" />
					Code
				</button>
				<button
					type="button"
					aria-pressed={preview}
					onClick={() => setPreview(true)}
				>
					<Eye size={14} aria-hidden="true" />
					Preview
				</button>
				<button
					type="button"
					aria-label="Expand HTML preview"
					title="Expand preview"
					onClick={() => {
						setExpanded(true);
						dialog.current?.showModal();
					}}
				>
					<Expand size={14} aria-hidden="true" />
				</button>
				{copy && <CopyButton copy={copy} label="code" text={source} />}
			</div>
			{preview ? (
				<HtmlFragment source={source} streaming={streaming} />
			) : (
				<HtmlSource source={source} />
			)}
			<dialog
				className="html-expanded"
				ref={dialog}
				aria-label="HTML preview"
				onClose={() => setExpanded(false)}
			>
				<div className="html-actions">
					<span>HTML preview</span>
					<button
						type="button"
						aria-label="Close HTML preview"
						onClick={() => dialog.current?.close()}
					>
						<X size={16} aria-hidden="true" />
					</button>
				</div>
				{expanded && <HtmlFragment source={source} streaming={streaming} />}
			</dialog>
		</div>
	);
}
