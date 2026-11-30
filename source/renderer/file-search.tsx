import {Search} from 'lucide-react';
import * as React from 'react';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {
	emptyFilePickerState,
	FilePickerController,
	type FilePickerState,
	formatTruncationNotice,
} from '@/renderer/file-picker-controller';
import {Icon} from '@/renderer/icons';
import {displayName} from '@/shared/files';

function splitDirectory(filePath: string): {name: string; directory: string} {
	const index = filePath.lastIndexOf('/');
	if (index < 0) return {name: filePath, directory: ''};
	return {
		name: filePath.slice(index + 1),
		directory: filePath.slice(0, index),
	};
}

export function FileSearch({
	projectId,
	onSelect,
	onEscape,
	onBlur,
	inputRef,
	children,
}: {
	projectId: string | null;
	onSelect(path: string): void;
	onEscape(): void;
	onBlur(): void;
	inputRef: React.RefObject<HTMLInputElement | null>;
	children: React.ReactNode;
}): React.ReactElement {
	const [state, setState] = useState<FilePickerState>(() =>
		emptyFilePickerState(projectId),
	);
	const controller = useRef<FilePickerController | null>(null);

	useEffect(() => {
		const next = new FilePickerController(window.desktop.files, setState);
		controller.current = next;
		return () => {
			next.dispose();
			controller.current = null;
		};
	}, []);

	useEffect(() => {
		const current = controller.current;
		if (!current) return;
		current.setProject(projectId);
		return () => current.close();
	}, [projectId]);

	const activeId =
		state.selectedIndex >= 0 && state.entries[state.selectedIndex]
			? `file-picker-option-${state.selectedIndex}`
			: undefined;

	useLayoutEffect(() => {
		if (activeId)
			document.getElementById(activeId)?.scrollIntoView({block: 'nearest'});
	}, [activeId]);

	const choose = (path: string | undefined) => {
		if (!path) return;
		controller.current?.close();
		onSelect(path);
	};

	const truncation = formatTruncationNotice(state.reasons);

	return (
		<div className="files-explorer">
			<div
				className="palette-search"
				onBlur={event => {
					if (!event.currentTarget.contains(event.relatedTarget)) onBlur();
				}}
			>
				<Search className="file-search-icon" size={14} aria-hidden="true" />
				<input
					ref={inputRef}
					role="combobox"
					aria-label="find a file in this project"
					aria-expanded={state.entries.length > 0}
					aria-autocomplete="list"
					aria-controls={
						state.entries.length ? 'file-picker-results' : undefined
					}
					aria-activedescendant={activeId}
					value={state.query}
					placeholder="search files"
					onChange={event => {
						const query = event.target.value;
						if (!query) controller.current?.close();
						else if (state.open) controller.current?.setQuery(query);
						else controller.current?.open(query);
					}}
					onKeyDown={event => {
						if (
							event.nativeEvent.isComposing ||
							event.nativeEvent.keyCode === 229
						)
							return;
						if (event.key === 'Escape') {
							event.preventDefault();
							controller.current?.close();
							onEscape();
						} else if (event.key === 'ArrowDown') {
							event.preventDefault();
							controller.current?.move(1);
						} else if (event.key === 'ArrowUp') {
							event.preventDefault();
							controller.current?.move(-1);
						} else if (event.key === 'Home' && state.entries.length > 0) {
							event.preventDefault();
							controller.current?.move('home');
						} else if (event.key === 'End' && state.entries.length > 0) {
							event.preventDefault();
							controller.current?.move('end');
						} else if (event.key === 'Enter') {
							event.preventDefault();
							choose(controller.current?.selectedEntry()?.path);
						}
					}}
				/>
				{state.query && (
					<button
						type="button"
						aria-label="clear file search"
						className="file-search-clear"
						onClick={() => {
							controller.current?.close();
							inputRef.current?.focus();
						}}
					>
						<Icon name="close" size={14} />
					</button>
				)}
			</div>
			{truncation && (
				<p className="file-picker-notice" role="status">
					{truncation}
				</p>
			)}
			<div hidden={state.open}>{children}</div>
			{state.open &&
				(state.error ? (
					<p className="palette-empty" role="alert">
						{state.error}
					</p>
				) : state.entries.length > 0 ? (
					<div
						id="file-picker-results"
						role="listbox"
						aria-label="matching project files"
						className="palette-results"
					>
						{state.entries.map((entry, index) => {
							const {name, directory} = splitDirectory(entry.path);
							const selected = index === state.selectedIndex;
							const dot = name.lastIndexOf('.');
							const stem = dot > 0 ? name.slice(0, dot) : name;
							const extension = dot > 0 ? name.slice(dot) : '';
							return (
								<div
									key={entry.path}
									id={`file-picker-option-${index}`}
									role="option"
									aria-label={displayName(entry.path)}
									tabIndex={-1}
									aria-selected={selected}
									className="palette-option file-picker-option"
									title={displayName(entry.path)}
									onPointerMove={() => controller.current?.selectIndex(index)}
									onMouseDown={event => event.preventDefault()}
									onClick={() => choose(entry.path)}
									onKeyDown={event => {
										if (event.key === 'Enter') choose(entry.path);
									}}
								>
									<span className="file-picker-name">
										<span>{displayName(stem)}</span>
										{extension && <span>{displayName(extension)}</span>}
									</span>
									{directory && (
										<span className="file-picker-dir">
											<bdi>{displayName(directory)}</bdi>
										</span>
									)}
								</div>
							);
						})}
					</div>
				) : state.status === 'loading' ? (
					<p className="palette-empty" role="status">
						searching project files…
					</p>
				) : (
					<p className="palette-empty" role="status">
						no matching files in this project.
					</p>
				))}
		</div>
	);
}
