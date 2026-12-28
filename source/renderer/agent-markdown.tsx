import {Globe} from 'lucide-react';
import * as React from 'react';
import Markdown, {type Components, type ExtraProps} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {CopyButton, CopyContext} from '@/renderer/copy-button';
import {
	fencedCodeText,
	isFenceClose,
	matchFenceOpen,
} from '@/renderer/copy-content';
import {HtmlFragment, HtmlPanel, htmlInMarkdown} from '@/renderer/html-preview';
import {findLocalUrls} from '@/shared/local-url';

const MarkdownSource = React.createContext('');
const Streaming = React.createContext(false);

export const LocalUrlContext = React.createContext<
	((url: string) => void) | undefined
>(undefined);

// Only a link that is entirely one localhost address survives; everything else stays text.
function localHref(href: string): string | null {
	const matches = findLocalUrls(href);
	return matches.length === 1 &&
		matches[0].start === 0 &&
		matches[0].end === href.length
		? matches[0].url
		: null;
}

function MarkdownLink({
	href,
	children,
}: {
	href?: string;
	children?: React.ReactNode;
}) {
	const open = React.useContext(LocalUrlContext);
	if (!open || !href)
		return <span className="stream-markdown-link">{children}</span>;
	return (
		<button
			type="button"
			className="stream-local-link"
			title={`open ${href} in the browser`}
			aria-description={`Open ${href} in the browser`}
			onClick={() => open(href)}
		>
			<Globe aria-hidden="true" size={14} strokeWidth={1.75} />
			{children}
		</button>
	);
}

function MarkdownPre({
	children,
	node,
}: React.ComponentProps<'pre'> & ExtraProps) {
	const copy = React.useContext(CopyContext);
	const source = React.useContext(MarkdownSource);
	const streaming = React.useContext(Streaming);
	const start = node?.position?.start.offset;
	const end = node?.position?.end.offset;
	const text =
		start === undefined || end === undefined
			? undefined
			: fencedCodeText(
					source.slice(start, end),
					source.slice(
						Math.max(
							source.lastIndexOf('\n', start - 1),
							source.lastIndexOf('\r', start - 1),
						) + 1,
						start,
					),
				);
	if (
		text &&
		start !== undefined &&
		/^(?:`{3,}|~{3,})[ \t]*html?(?:\s|$)/i.test(source.slice(start, end))
	) {
		return <HtmlPanel source={text} streaming={streaming} />;
	}
	return (
		<div className="stream-code-block">
			{copy && text !== undefined && text.length > 0 && (
				<CopyButton copy={copy} label="code" text={text} />
			)}
			<pre>{children}</pre>
		</div>
	);
}

function LiveText({text}: {text: string}) {
	const [previous, setPrevious] = React.useState({text, starts: [0]});
	if (previous.text !== text) {
		const starts = text.startsWith(previous.text)
			? [...previous.starts.slice(-15), previous.text.length]
			: [0];
		setPrevious({text, starts});
	}
	return (
		<>
			{text.slice(0, previous.starts[0])}
			{previous.starts.map((start, index) => (
				<span className="stream-fresh" key={start}>
					{text.slice(start, previous.starts[index + 1])}
				</span>
			))}
		</>
	);
}

function LiveContent({children}: React.PropsWithChildren) {
	if (!React.useContext(Streaming)) return children;
	return React.Children.map(children, child =>
		typeof child === 'string' && child ? <LiveText text={child} /> : child,
	);
}

const components: Components = {
	article: function HtmlSection({children}) {
		const streaming = React.useContext(Streaming);
		return typeof children === 'string' ? (
			<HtmlFragment source={children} streaming={streaming} />
		) : null;
	},
	p: ({children}) => (
		<p>
			<LiveContent>{children}</LiveContent>
		</p>
	),
	strong: ({children}) => (
		<strong>
			<LiveContent>{children}</LiveContent>
		</strong>
	),
	li: ({node: _, children, ...props}) => (
		<li {...props}>
			<LiveContent>{children}</LiveContent>
		</li>
	),
	code: ({node: _, children, ...props}) => (
		<code {...props}>
			<LiveContent>{children}</LiveContent>
		</code>
	),
	a: MarkdownLink,
	pre: MarkdownPre,
	img: ({alt}) => (
		<span className="stream-resource">
			[image not loaded: {alt || 'image'}]
		</span>
	),
	input: ({checked, type}) =>
		type === 'checkbox' ? (
			<input checked={checked} disabled type="checkbox" />
		) : null,
};

const listItemStart = /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|\r?\n?$)/;

// Checks for constructs whose meaning spans blocks: CommonMark link reference
// definitions (including multiline, escaped-bracket or blockquote-nested labels),
// GFM footnotes and line-start HTML. Linear in input length.
function hasCrossBlockSyntax(text: string): boolean {
	if (/\[\^|^[ \t]{0,3}</m.test(text)) return true;
	const lines = text.split(/\r?\n/);
	let inLabel = false;
	for (const rawLine of lines) {
		const line = rawLine.replace(/^(?: {0,3}>[ \t]?)+/, '');
		if (line.trim() === '') {
			inLabel = false;
			continue;
		}
		let start = 0;
		if (!inLabel) {
			const match = /^ {0,3}\[/.exec(line);
			if (!match) continue;
			inLabel = true;
			start = match[0].length;
		}
		for (let i = start; i < line.length; i++) {
			const ch = line[i];
			if (ch === '\\') {
				i++;
				continue;
			}
			if (ch === '[') {
				inLabel = false;
				break;
			}
			if (ch === ']') {
				if (line[i + 1] === ':') return true;
				inLabel = false;
				break;
			}
		}
	}
	return false;
}

// Splits at a blank line only when the next line starts a new top-level block,
// so each part parses as it would inside the whole text. Text that can refer
// across blocks (link definitions, footnotes, HTML) stays in one block.
export function splitMarkdownBlocks(text: string): string[] {
	if (hasCrossBlockSyntax(text)) return [text];
	const blocks: string[] = [];
	let block = '';
	let content = false;
	let fence: string | null = null;
	let afterBlank = false;
	for (const line of text.split(/(?<=\n)/)) {
		const blank = line.trim() === '';
		if (
			afterBlank &&
			fence === null &&
			content &&
			!blank &&
			!/^\s/.test(line) &&
			!listItemStart.test(line)
		) {
			blocks.push(block);
			block = '';
			content = false;
		}
		block += line;
		content ||= !blank;
		if (fence === null) {
			fence = matchFenceOpen(line);
		} else if (isFenceClose(line, fence)) {
			fence = null;
		}
		afterBlank = blank;
	}
	blocks.push(block);
	return blocks;
}

// Settled blocks skip parsing while a reply streams.
const MarkdownBlock = React.memo(function MarkdownBlock({
	text,
}: {
	text: string;
}) {
	// CommonMark treats a bare number and full stop as an empty list item.
	if (/^ {0,3}\d{1,9}\.[ \t\r\n]*$/.test(text)) return <p>{text.trim()}</p>;
	return (
		<MarkdownSource.Provider value={text}>
			<Markdown
				skipHtml
				remarkPlugins={[remarkGfm]}
				rehypePlugins={text.includes('<') ? [htmlInMarkdown] : []}
				unwrapDisallowed
				urlTransform={url => localHref(url) ?? ''}
				allowedElements={[
					'p',
					'h1',
					'h2',
					'h3',
					'h4',
					'h5',
					'h6',
					'blockquote',
					'ul',
					'ol',
					'li',
					'pre',
					'code',
					'strong',
					'article',
					'span',
					'mark',
					'kbd',
					'sub',
					'sup',
					'small',
					'b',
					'i',
					's',
					'u',
					'em',
					'del',
					'hr',
					'br',
					'a',
					'img',
					'input',
					'table',
					'thead',
					'tbody',
					'tr',
					'th',
					'td',
				]}
				components={components}
			>
				{text}
			</Markdown>
		</MarkdownSource.Provider>
	);
});

// Swappable while DEC-39 is proposed. Only localhost links act, and only through the opener; main still applies the origin policy.
export const AgentMarkdown = React.memo(function AgentMarkdown({
	text,
	streaming,
}: {
	text: string;
	streaming?: boolean;
}) {
	const isDocument =
		/^(?:[ \t]*\r?\n)* {0,3}(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(text);
	const close = isDocument && /<\/html\s*>[ \t]*(?:\r?\n|$)/i.exec(text);
	const end = close
		? close.index + close[0].length
		: isDocument
			? text.length
			: 0;
	const markdown = text.slice(end);
	return (
		<div className="stream-markdown">
			{isDocument && (
				<HtmlPanel
					source={text.slice(0, end)}
					document
					streaming={streaming && !markdown}
				/>
			)}
			{markdown &&
				splitMarkdownBlocks(markdown).map((block, index, blocks) => (
					<Streaming.Provider
						key={index}
						value={!!streaming && index === blocks.length - 1}
					>
						<MarkdownBlock text={block} />
					</Streaming.Provider>
				))}
		</div>
	);
});
