import {
	Bot,
	ExternalLink,
	FileDiff,
	Folder,
	FolderOpen,
	GitPullRequest,
	Globe,
	MessageSquarePlus,
	SquareTerminal,
} from 'lucide-react';
import * as React from 'react';
import {FileSearch} from '@/renderer/file-search';
import {useGitAction} from '@/renderer/git-actions';
import type {WorkbenchTab} from '@/renderer/workbench-tabs';
import {formatKeyboardChord, type KeyboardBindings} from '@/shared/keyboard';

export interface StandaloneLauncher {
	chatProjectId: string | null;
	onOpenFolder(): void;
	openFolderReason?: string;
}

const surfaces = [
	['browser', 'Browser', Globe],
	['terminal', 'Terminal', SquareTerminal],
	['files', 'Files', Folder],
	['review', 'Changes', FileDiff],
	['pulls', 'Pull requests', GitPullRequest],
	['subagents', 'Subagents', Bot],
	['chat', 'Side chat', MessageSquarePlus],
] as const;

export function TabLauncher({
	projectId,
	standalone,
	bindings,
	mac,
	onTab,
	onOpenUrl,
	chatNumber,
}: {
	projectId: string | null;
	standalone?: StandaloneLauncher;
	bindings: KeyboardBindings;
	mac: boolean;
	onTab(tab: WorkbenchTab): void;
	onOpenUrl(url: string): void;
	chatNumber: number;
}) {
	const input = React.useRef<HTMLInputElement>(null);
	const {busy, message, run} = useGitAction();
	React.useEffect(() => {
		input.current?.focus();
	}, []);
	const actions = (
		<>
			<div className="launch-actions">
				{surfaces.map(([id, label, Icon]) => {
					const disabled =
						id === 'chat' || id === 'subagents'
							? !(standalone?.chatProjectId || projectId)
							: id === 'browser'
								? !!standalone
								: !projectId || (id === 'pulls' && busy);
					return (
						<button
							key={id}
							type="button"
							disabled={disabled}
							title={
								id === 'pulls' ? 'Open pull requests on GitHub' : undefined
							}
							onClick={() => {
								if (id === 'pulls') {
									if (projectId) void run({projectId, action: 'pulls'});
								} else onTab(id === 'chat' ? `chat:${chatNumber}` : id);
							}}
						>
							<Icon size={16} aria-hidden="true" />
							<span>{label}</span>
							{id === 'pulls' ? (
								<ExternalLink size={13} aria-hidden="true" />
							) : (
								id !== 'chat' &&
								id !== 'subagents' &&
								!disabled && (
									<kbd aria-hidden="true">
										{formatKeyboardChord(bindings[id], mac)}
									</kbd>
								)
							)}
						</button>
					);
				})}
			</div>
			{message && (
				<p role="status" className="files-hint">
					{message}
				</p>
			)}
		</>
	);
	return (
		<div className="tab-launcher">
			<h3>Open a surface</h3>
			{standalone ? (
				<>
					{actions}
					<button
						className="launch-folder"
						type="button"
						disabled={!!standalone.openFolderReason}
						title={standalone.openFolderReason}
						onClick={standalone.onOpenFolder}
					>
						<FolderOpen size={16} aria-hidden="true" />
						Open a project folder
					</button>
				</>
			) : (
				<FileSearch
					projectId={projectId}
					inputRef={input}
					onSelect={path => onTab(`file:${path}`)}
					onEscape={() => input.current?.focus()}
					onBlur={() => {}}
					onOpenUrl={onOpenUrl}
				>
					{actions}
				</FileSearch>
			)}
		</div>
	);
}
