import * as React from 'react';
import {
	FilePreview,
	FilePreviewHeader,
	useFileWrap,
} from '@/renderer/file-preview';
import {useFiles, useFilesView} from '@/renderer/use-files';

export interface EditorGuard {
	close(): boolean;
	confirm(): boolean;
}

export function EditorTab({
	projectId,
	path,
	attachReason,
	onAttach,
	onOpenEditor,
	onReveal,
	onClose,
	guards,
}: {
	projectId: string;
	path: string;
	attachReason: string | null;
	onAttach(path: string): void;
	onOpenEditor(path: string, line?: number): void;
	onReveal(path: string): void;
	onClose(): void;
	guards: Map<string, EditorGuard>;
}) {
	const {controller, open, save, edit, closePreview, confirmDiscard} = useFiles(
		projectId,
		true,
	);
	const {state} = useFilesView(controller);
	const editor = React.useRef<{save(): void}>(null);
	const {wrap, onWrap} = useFileWrap(path);
	React.useEffect(() => {
		open(path);
	}, [path, open]);
	React.useEffect(() => {
		const key = `file:${path}`;
		guards.set(key, {close: closePreview, confirm: confirmDiscard});
		return () => {
			guards.delete(key);
		};
	}, [path, guards, closePreview, confirmDiscard]);
	if (!state.preview) return null;
	return (
		<>
			<FilePreviewHeader
				preview={state.preview}
				wrap={wrap}
				onWrap={onWrap}
				onSave={() => editor.current?.save()}
				attachReason={attachReason}
				onAttach={onAttach}
				onOpenEditor={onOpenEditor}
				onReveal={onReveal}
				onClose={onClose}
			/>
			<FilePreview
				preview={state.preview}
				editorRef={editor}
				wrap={wrap}
				attachReason={attachReason}
				onDirty={edit}
				onSave={text => void save(text)}
			/>
		</>
	);
}
