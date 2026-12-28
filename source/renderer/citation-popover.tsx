import {MessagesSquare, Quote} from 'lucide-react';
import * as React from 'react';
import {createPortal} from 'react-dom';
import type {Passage} from '@/renderer/citation-source';
import type {Citation} from '@/renderer/citations';
import {useDictation} from '@/renderer/use-dictation';

function CitationPopover({
	range,
	editing,
	onClose,
	children,
}: React.PropsWithChildren<{
	range: Range | HTMLElement;
	editing: boolean;
	onClose(): void;
}>) {
	const box = React.useRef<HTMLDivElement>(null);
	const close = React.useEffectEvent(onClose);
	React.useLayoutEffect(() => {
		const node = box.current;
		if (!node) return;
		const place = () => {
			const rect =
				Array.from(range.getClientRects())
					.reverse()
					.find(rect => rect.width > 0 && rect.height > 0) ??
				range.getBoundingClientRect();
			const width = node.offsetWidth;
			const height = node.offsetHeight;
			const left = editing ? rect.right - width / 2 : rect.right - 16;
			const top =
				editing || left + width > window.innerWidth - 10
					? rect.top > height + 14
						? rect.top - height - 6
						: rect.bottom + 6
					: rect.top + (rect.height - height) / 2;
			node.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
			node.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
		};
		const outside = (event: PointerEvent) => {
			if (!node.contains(event.target as Node)) close();
		};
		const key = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
				return;
			if (event.key === 'Escape') {
				event.preventDefault();
				close();
			}
			if (
				!editing &&
				event.key === 'Tab' &&
				!node.contains(document.activeElement)
			) {
				event.preventDefault();
				node.querySelector('button')?.focus({preventScroll: true});
			}
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(node);
		window.addEventListener('resize', place);
		window.addEventListener('scroll', place, true);
		document.addEventListener('pointerdown', outside, true);
		document.addEventListener('keydown', key);
		return () => {
			observer.disconnect();
			window.removeEventListener('resize', place);
			window.removeEventListener('scroll', place, true);
			document.removeEventListener('pointerdown', outside, true);
			document.removeEventListener('keydown', key);
		};
	}, [range, editing]);
	return createPortal(
		<div
			ref={box}
			className="citation-popover"
			role={editing ? 'dialog' : 'toolbar'}
			aria-label={editing ? 'Citation comment' : 'Selected reply'}
			onBlur={event => {
				if (
					!editing &&
					event.relatedTarget &&
					!event.currentTarget.contains(event.relatedTarget)
				)
					onClose();
			}}
		>
			{children}
		</div>,
		document.querySelector('.app-shell') ?? document.body,
	);
}

export function SelectionTools({
	passage,
	onCite,
	onAsk,
	onClose,
}: {
	passage: Passage;
	onCite(): void;
	onAsk?(citation: Citation): void;
	onClose(): void;
}) {
	const long = passage.citation.text.length > 2000;
	return (
		<CitationPopover range={passage.range} editing={false} onClose={onClose}>
			<button
				type="button"
				onMouseDown={event => event.preventDefault()}
				disabled={long}
				onClick={onCite}
			>
				<Quote size={14} aria-hidden="true" />
				{long ? 'Select up to 2,000 characters' : 'Cite'}
			</button>
			{onAsk && !long && (
				<button
					type="button"
					onMouseDown={event => event.preventDefault()}
					onClick={() => onAsk(passage.citation)}
				>
					<MessagesSquare size={14} aria-hidden="true" />
					Ask in side chat
				</button>
			)}
		</CitationPopover>
	);
}

export function CommentEditor({
	citation,
	range,
	canSend,
	onSave,
	onClose,
}: {
	citation: Citation;
	range: Range | HTMLElement;
	canSend: boolean;
	onSave(comment: string, send: boolean): void;
	onClose(): void;
}) {
	const [comment, setComment] = React.useState(citation.comment);
	const field = React.useRef<HTMLTextAreaElement>(null);
	const voice = useDictation(
		field,
		citation.source.scope,
		comment,
		true,
		setComment,
	);
	const disabled = voice.active || comment.length > 800;
	React.useLayoutEffect(() => {
		field.current?.focus({preventScroll: true});
	}, []);
	return (
		<CitationPopover range={range} editing onClose={onClose}>
			<textarea
				ref={field}
				aria-label="Optional comment"
				placeholder="Add an optional comment…"
				value={voice.value}
				maxLength={800}
				readOnly={voice.active}
				onChange={event => setComment(event.target.value)}
				onKeyDown={event => {
					if (
						event.key !== 'Enter' ||
						event.shiftKey ||
						event.altKey ||
						event.nativeEvent.isComposing ||
						event.nativeEvent.keyCode === 229
					)
						return;
					event.preventDefault();
					const send = event.ctrlKey || event.metaKey;
					if (!disabled && (!send || canSend)) onSave(comment.trim(), send);
				}}
			/>
			{voice.notice}
			<div>
				{voice.buttons}
				<button type="button" onClick={onClose}>
					Cancel
				</button>
				<button
					type="button"
					className="citation-save"
					disabled={disabled}
					onClick={() => onSave(comment.trim(), false)}
				>
					Save <kbd>↵</kbd>
				</button>
				<button
					type="button"
					disabled={disabled || !canSend}
					onClick={() => onSave(comment.trim(), true)}
				>
					Send{' '}
					<kbd>{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'}↵</kbd>
				</button>
			</div>
		</CitationPopover>
	);
}
