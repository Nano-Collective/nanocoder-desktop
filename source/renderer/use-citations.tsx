import * as React from 'react';
import {CommentEditor, SelectionTools} from '@/renderer/citation-popover';
import {
	findPassage,
	type Passage,
	selectedPassage,
	showPassage,
} from '@/renderer/citation-source';
import {
	type Citation,
	type CitationSpan,
	citationDraft,
	citationSlice,
	citationText,
	editCitationDraft,
	insertCitation,
	updateCitations,
} from '@/renderer/citations';
import {MAX_PROMPT_LENGTH} from '@/shared/ipc';

type Editor = {
	citation: Citation;
	range: Range | HTMLElement;
	at: number;
	span?: CitationSpan;
	draft: string;
};

export interface CitationOptions {
	book?: Map<string, Citation[]>;
	initial?: Citation;
	onAskInSideChat?(citation: Citation): void;
}

function highlight(range: Range | null) {
	if (!range) return;
	const mark = new Highlight(range);
	CSS.highlights.set('cited-passage', mark);
	return () => {
		if (CSS.highlights.get('cited-passage') === mark)
			CSS.highlights.delete('cited-passage');
	};
}

export function useCitations(
	input: React.RefObject<HTMLTextAreaElement | null>,
	{
		draft,
		historyScope: scope = '',
		citations,
		onDraft,
		onSend,
	}: {
		draft: string;
		historyScope?: string;
		citations?: CitationOptions;
		onDraft(value: string): void;
		onSend(): void;
	},
	enabled: boolean,
	canSend: boolean,
) {
	const [local] = React.useState(
		() =>
			new Map<string, Citation[]>(
				citations?.initial ? [[scope, [citations.initial]]] : [],
			),
	);
	const book = citations?.book ?? local;
	const saved = book.get(scope);
	const view = React.useMemo(
		() => citationDraft(draft, saved ?? []),
		[draft, saved],
	);
	const [passage, setPassage] = React.useState<Passage | null>(null);
	const [editor, setEditor] = React.useState<Editor | null>(null);
	const [target, setTarget] = React.useState<Range | null>(null);
	const [notice, setNotice] = React.useState('');
	const mirror = React.useRef<HTMLDivElement>(null);
	const caret = React.useRef<{scope: string; value: string; at: number} | null>(
		null,
	);
	const remember = (field: HTMLTextAreaElement) => {
		const selection = window.getSelection();
		if (selection && !selection.isCollapsed && selection.anchorNode !== field)
			return;
		let at = field.selectionEnd;
		if (field.value === view.value && field.selectionStart === at) {
			const hit = view.spans.find(({start, end}) => start < at && at < end);
			if (hit) {
				at = at - hit.start < hit.end - at ? hit.start : hit.end;
				field.setSelectionRange(at, at);
			}
		}
		caret.current = {scope, value: field.value, at};
	};
	const pending = React.useRef<{
		draft: string;
		at: number;
		send: boolean;
	} | null>(null);
	React.useLayoutEffect(() => {
		setPassage(null);
		setEditor(null);
		setTarget(null);
		setNotice('');
		if (!enabled || !scope) return;
		let selecting = false;
		const start = (event: PointerEvent) => {
			selecting =
				event.button === 0 &&
				event.target instanceof Element &&
				!!event.target.closest('.gate-message-agent .stream-markdown');
			if (selecting) setPassage(null);
		};
		const select = () => {
			if (selecting) return;
			const node = input.current;
			if (!node || document.activeElement?.closest('.citation-popover')) return;
			const next = selectedPassage(node, scope);
			setPassage(next);
			if (next) setTarget(null);
		};
		const finish = () => {
			if (!selecting) return;
			selecting = false;
			select();
		};
		const reset = () => {
			selecting = false;
		};
		document.addEventListener('pointerdown', start, true);
		document.addEventListener('pointerup', finish, true);
		document.addEventListener('pointercancel', reset, true);
		window.addEventListener('blur', reset);
		document.addEventListener('selectionchange', select);
		return () => {
			document.removeEventListener('pointerdown', start, true);
			document.removeEventListener('pointerup', finish, true);
			document.removeEventListener('pointercancel', reset, true);
			window.removeEventListener('blur', reset);
			document.removeEventListener('selectionchange', select);
		};
	}, [input, scope, enabled]);
	React.useLayoutEffect(() => {
		if (editor && draft !== editor.draft) setEditor(null);
	}, [draft, editor]);
	React.useLayoutEffect(() => {
		if (editor)
			return highlight(editor.range instanceof Range ? editor.range : null);
		if (!target) return;
		const clear = highlight(target);
		const timer = setTimeout(() => setTarget(null), 2400);
		return () => {
			clear?.();
			clearTimeout(timer);
		};
	}, [editor, target]);
	React.useLayoutEffect(() => {
		const field = input.current;
		const layer = mirror.current;
		if (!field || !layer || !view.spans.length) return;
		const align = () => {
			layer.style.width = `${field.clientWidth}px`;
			layer.scrollTop = field.scrollTop;
		};
		align();
		const observer = new ResizeObserver(align);
		observer.observe(field);
		return () => observer.disconnect();
	}, [input, view.spans.length]);
	React.useLayoutEffect(() => {
		const action = pending.current;
		if (!action) return;
		pending.current = null;
		const field = input.current;
		if (!field || action.draft !== draft) return;
		field.focus({preventScroll: true});
		field.setSelectionRange(action.at, action.at);
		remember(field);
		if (action.send && canSend && draft.trim().length <= MAX_PROMPT_LENGTH)
			onSend();
	});
	const close = () => {
		setEditor(null);
		setPassage(null);
		window.getSelection()?.removeAllRanges();
		input.current?.focus({preventScroll: true});
	};
	const rememberCitations = (entries: Citation[]) => {
		book.delete(scope);
		book.set(scope, entries);
		if (book.size > 64) book.delete(book.keys().next().value ?? '');
	};
	const save = (comment: string, send: boolean) => {
		if (!editor || !enabled || editor.draft !== draft) return;
		const citation = {...editor.citation, comment};
		const {at, span} = editor;
		const before = citationSlice(view, 0, at);
		const after = citationSlice(view, span?.end ?? at, view.value.length);
		const next = span
			? before + citationText(citation) + after
			: insertCitation(before + after, before.length, citation);
		const entries = updateCitations(view, at, span?.end ?? at, citation);
		rememberCitations(entries);
		const inserted = citationDraft(next, entries).spans.find(
			item => item.citation === citation,
		);
		pending.current = {
			draft: next,
			at: inserted?.end ?? next.length - after.length,
			send,
		};
		setEditor(null);
		setPassage(null);
		onDraft(next);
	};
	const jump = (span: CitationSpan, edit: boolean, button: HTMLElement) => {
		if (edit && !enabled) return;
		const range = findPassage(span.citation);
		if (range) showPassage(range);
		setNotice(range ? '' : 'The original passage is not visible in this chat.');
		if (edit)
			setEditor({
				citation: span.citation,
				range: range ?? button,
				at: span.start,
				span,
				draft,
			});
		else setTarget(range);
	};
	const keyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (
			!view.spans.length ||
			event.nativeEvent.isComposing ||
			event.nativeEvent.keyCode === 229 ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			event.shiftKey
		)
			return false;
		const field = event.currentTarget;
		const at = field.selectionStart;
		if (at !== field.selectionEnd) return false;
		const backwards = event.key === 'Backspace' || event.key === 'ArrowLeft';
		const forward = event.key === 'Delete' || event.key === 'ArrowRight';
		const span = view.spans.find(({start, end}) =>
			backwards ? start < at && end >= at : forward && start <= at && end > at,
		);
		if (!span) return false;
		event.preventDefault();
		if (event.key.startsWith('Arrow')) {
			const position = backwards ? span.start : span.end;
			field.setSelectionRange(position, position);
		} else {
			const next =
				citationSlice(view, 0, span.start) +
				citationSlice(view, span.end, view.value.length);
			pending.current = {draft: next, at: span.start, send: false};
			rememberCitations(updateCitations(view, span.start, span.end));
			onDraft(next);
		}
		return true;
	};
	const overlay = view.spans.length ? (
		<div ref={mirror} className="citation-mirror">
			{view.spans.map((span, index) => (
				<React.Fragment key={span.start}>
					<span aria-hidden="true">
						{view.value.slice(view.spans[index - 1]?.end ?? 0, span.start)}
					</span>
					<button
						type="button"
						aria-label={`Show cited passage: ${span.citation.text}`}
						title={span.citation.text}
						onClick={event => jump(span, false, event.currentTarget)}
					>
						{view.value.slice(span.start, span.end - 1)}
					</button>
					<button
						type="button"
						aria-label="Edit citation comment"
						title="Edit comment"
						onClick={event => jump(span, true, event.currentTarget)}
					>
						✎
					</button>
				</React.Fragment>
			))}
			<span aria-hidden="true">{view.value.slice(view.spans.at(-1)?.end)}</span>
		</div>
	) : null;
	return {
		value: view.value,
		remember,
		clipboard: (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
			const {selectionStart, selectionEnd} = event.currentTarget;
			if (
				!view.spans.some(
					({start, end}) => selectionStart <= start && selectionEnd >= end,
				)
			)
				return;
			event.preventDefault();
			event.clipboardData.setData(
				'text/plain',
				citationSlice(view, selectionStart, selectionEnd),
			);
			if (event.type === 'cut' && enabled) {
				const next =
					citationSlice(view, 0, selectionStart) +
					citationSlice(view, selectionEnd, view.value.length);
				pending.current = {draft: next, at: selectionStart, send: false};
				rememberCitations(updateCitations(view, selectionStart, selectionEnd));
				onDraft(next);
			}
		},
		change: (next: string, caret?: number) =>
			onDraft(editCitationDraft(view, next, caret)),
		keyDown,
		overlay,
		onScroll: (event: React.UIEvent<HTMLTextAreaElement>) => {
			if (mirror.current)
				mirror.current.scrollTop = event.currentTarget.scrollTop;
		},
		tools: (
			<>
				{notice && (
					<p role="status" className="gate-hint">
						{notice}
					</p>
				)}
				{enabled && editor && editor.draft === draft ? (
					<CommentEditor
						{...editor}
						canSend={canSend}
						onClose={close}
						onSave={save}
					/>
				) : (
					enabled &&
					passage && (
						<SelectionTools
							passage={passage}
							onClose={() => setPassage(null)}
							onCite={() => {
								const last = caret.current;
								const at =
									last?.scope === scope && last.value === view.value
										? last.at
										: view.value.length;
								setEditor({...passage, at, draft});
								setPassage(null);
								window.getSelection()?.removeAllRanges();
							}}
							onAsk={
								citations?.onAskInSideChat &&
								(citation => {
									setPassage(null);
									window.getSelection()?.removeAllRanges();
									citations.onAskInSideChat?.(citation);
								})
							}
						/>
					)
				)}
			</>
		),
	};
}
