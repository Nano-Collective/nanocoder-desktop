import {
	CodeXml,
	CornerDownLeft,
	FileImage,
	FileText,
	Globe,
	Table2,
} from 'lucide-react';
import * as React from 'react';
import {
	emptyFilePickerState,
	FilePickerController,
	formatTruncationNotice,
} from '@/renderer/file-picker-controller';
import {parentPath} from '@/renderer/files-controller';
import {displayName} from '@/shared/files';

function suggestionIcon(name: string) {
	if (/\.(csv|tsv|xlsx?)$/i.test(name)) return Table2;
	if (/\.(png|jpe?g|webp|gif|bmp|avif|ico|svg)$/i.test(name)) return FileImage;
	if (/\.(html?|xhtml)$/i.test(name)) return Globe;
	if (/\.(tsx?|jsx?|json|css|py|rs|go|java|cpp|swift|sh)$/i.test(name))
		return CodeXml;
	return FileText;
}

export function fileToken(draft: string, start: number, end: number) {
	if (start !== end || /\S/.test(draft[end] ?? '')) return null;
	const match = /(?:^|\s)@([^\s@]*)$/.exec(draft.slice(0, end));
	return match
		? {query: match[1], start: end - match[1].length - 1, end}
		: null;
}

export function useComposerFiles(
	input: React.RefObject<HTMLTextAreaElement | null>,
	projectId: string | null,
	scope: string | undefined,
	draft: string,
	onDraft: (value: string) => void,
	onAttach: ((path: string) => false | void) | undefined,
) {
	const id = React.useId();
	const popup = React.useRef<HTMLDivElement>(null);
	const controller = React.useRef<FilePickerController | null>(null);
	const [state, setState] = React.useState(() => emptyFilePickerState(null));
	const [token, setToken] = React.useState<ReturnType<typeof fileToken>>(null);
	const previousScope = React.useRef(scope);
	const caret = React.useRef<number | null>(null);
	const close = () => setToken(null);
	const update = (node: HTMLTextAreaElement) => {
		if (!projectId) return;
		setToken(fileToken(node.value, node.selectionStart, node.selectionEnd));
	};
	const start = (reset = false) => {
		const prefix = reset && token ? draft.slice(0, token.start) : draft;
		const suffix = reset && token ? draft.slice(token.end) : '';
		const next = `${prefix}${prefix && !/\s$/.test(prefix) ? ' ' : ''}@${suffix}`;
		const end = next.length - suffix.length;
		setToken(fileToken(next, end, end));
		caret.current = end;
		onDraft(next);
		input.current?.focus();
	};
	React.useLayoutEffect(() => {
		if (previousScope.current !== scope) setToken(null);
		previousScope.current = scope;
	}, [scope]);
	React.useLayoutEffect(() => {
		setToken(null);
		if (!projectId) return;
		const next = new FilePickerController(window.desktop.files, setState);
		controller.current = next;
		next.setProject(projectId);
		return () => {
			next.dispose();
			controller.current = null;
		};
	}, [projectId]);
	const query = token?.query;
	React.useLayoutEffect(() => {
		const picker = controller.current;
		if (!picker || query === undefined) picker?.close();
		else if (picker.getState().open) picker.setQuery(query);
		else picker.open(query);
	}, [query]);
	const open =
		!!token &&
		!!projectId &&
		state.open &&
		state.projectId === projectId &&
		state.query === query;
	const activeId =
		open && state.selectedIndex >= 0
			? `${id}-${state.selectedIndex}`
			: undefined;
	React.useLayoutEffect(() => {
		if (open) popup.current?.showPopover();
	}, [open]);
	React.useLayoutEffect(() => {
		if (activeId)
			document.getElementById(activeId)?.scrollIntoView({block: 'nearest'});
	}, [activeId]);
	React.useLayoutEffect(() => {
		const node = input.current;
		if (node && caret.current !== null) {
			node.setSelectionRange(caret.current, caret.current);
			caret.current = null;
		}
		if (token && draft.slice(token.start, token.end) !== `@${token.query}`)
			setToken(null);
	}, [draft, input, token]);
	const choose = (path: string) => {
		if (!token || !onAttach || !open) return;
		close();
		if (onAttach(path) === false) return;
		caret.current = token.start;
		onDraft(draft.slice(0, token.start) + draft.slice(token.end));
		input.current?.focus();
	};
	const keyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (
			!open ||
			event.nativeEvent.isComposing ||
			event.nativeEvent.keyCode === 229 ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		)
			return false;
		if (event.key === 'Escape') close();
		else if (event.key === 'ArrowDown' || event.key === 'ArrowUp')
			controller.current?.move(event.key === 'ArrowDown' ? 1 : -1);
		else if (event.key === 'Enter') {
			const entry = state.entries[state.selectedIndex];
			if (entry) choose(entry.path);
		} else return false;
		event.preventDefault();
		event.stopPropagation();
		return true;
	};
	const notice = formatTruncationNotice(state.reasons);
	return {
		close,
		start,
		update,
		keyDown,
		attributes: {
			onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
				const node = event.currentTarget;
				if (
					token &&
					(node.selectionStart !== token.end || node.selectionEnd !== token.end)
				)
					close();
			},
			'aria-controls': open ? id : undefined,
			'aria-activedescendant': activeId,
			'aria-autocomplete': projectId ? ('list' as const) : undefined,
		},
		popup: open && (
			<div ref={popup} popover="manual" className="composer-files">
				<div>Project files</div>
				<div role="listbox" id={id} aria-label="Project files">
					{state.entries.map(({name, path}, index) => {
						const Icon = suggestionIcon(name);
						return (
							<button
								key={path}
								id={`${id}-${index}`}
								type="button"
								role="option"
								tabIndex={-1}
								title={displayName(path)}
								aria-selected={index === state.selectedIndex}
								onMouseDown={event => event.preventDefault()}
								onMouseMove={() => controller.current?.selectIndex(index)}
								onClick={() => choose(path)}
							>
								<Icon size={16} aria-hidden="true" />
								<span>{displayName(name)}</span>
								<small>{displayName(parentPath(path))}</small>
								{index === state.selectedIndex && (
									<CornerDownLeft size={14} aria-hidden="true" />
								)}
							</button>
						);
					})}
				</div>
				{!state.entries.length && (
					<div role="status">
						{state.error ??
							(state.status === 'loading' ? 'Searching…' : 'No matches')}
						{query && state.status === 'ready' && (
							<button
								type="button"
								onMouseDown={event => event.preventDefault()}
								onClick={() => start(true)}
							>
								Clear search
							</button>
						)}
					</div>
				)}
				{notice && <div>{notice}</div>}
				<footer>
					<span>↑ ↓ Navigate</span>
					<span>Enter Attach</span>
					<span>Esc Close</span>
				</footer>
			</div>
		),
	};
}
