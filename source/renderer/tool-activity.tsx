import {
	BookOpen,
	FilePenLine,
	Files,
	FolderOpen,
	Globe,
	ListChecks,
	type LucideIcon,
	Search,
	SquareTerminal,
	Wrench,
} from 'lucide-react';
import * as React from 'react';
import type {TranscriptItem} from '@/renderer/transcript';
import {transcriptFieldId} from '@/renderer/transcript-find';

export type ToolItem = Extract<TranscriptItem, {kind: 'tool'}>;

type Action = [
	icon: LucideIcon,
	verb: string,
	active: string,
	completed: string,
];
const actions = new Map<string, Action>([
	['read', [BookOpen, 'Read', 'Reading', 'Read']],
	['list_directory', [FolderOpen, 'List', 'Listing', 'Listed']],
	['execute', [SquareTerminal, 'Run', 'Running', 'Ran']],
	['edit', [FilePenLine, 'Edit', 'Editing', 'Edited']],
	['search', [Search, 'Search', 'Searching', 'Searched']],
	['fetch', [Globe, 'Fetch', 'Fetching', 'Fetched']],
]);
const names = new Map([
	['read_file', 'read'],
	['list_directory', 'list_directory'],
	['execute_bash', 'execute'],
	['write_file', 'edit'],
	['string_replace', 'edit'],
	['diff_edit', 'edit'],
	['edit_notebook', 'edit'],
	['fetch_url', 'fetch'],
	['search_file_contents', 'search'],
	['find_files', 'search'],
]);

export function ToolLine({
	item,
	rowKey,
	active,
	interrupted,
	foldable,
}: {
	item: ToolItem;
	rowKey: string;
	active: boolean;
	interrupted: boolean;
	foldable: boolean;
}) {
	const {title, status} = item;
	const match = /^([a-z_]+):\s+(?=\S)/u.exec(title);
	const name = match && names.get(match[1]);
	const prefix = name ? match[0] : '';
	const action = actions.get(name || item.toolKind || '');
	const SymbolIcon = action?.[0] ?? Wrench;
	const finished = status === 'completed' && !item.approvalOnly;
	const running = status === 'in_progress' && active;
	const stale = !active && (status === 'in_progress' || status === 'pending');
	const verb =
		action &&
		(prefix || !title.toLowerCase().startsWith(action[1].toLowerCase() + ' '))
			? action[running ? 2 : finished ? 3 : 1]
			: undefined;
	const state = stale
		? interrupted
			? 'interrupted'
			: 'result not reported'
		: item.approvalOnly && status === 'completed'
			? 'approved · execution result not reported'
			: status === 'in_progress'
				? 'running'
				: status.replaceAll('_', ' ');
	return (
		<React.Fragment>
			<SymbolIcon
				size={15}
				strokeWidth={1.75}
				className="stream-action-icon"
				aria-hidden="true"
			/>
			<span className="stream-action-text" title={title}>
				{verb && <span className="stream-tool-verb">{verb} </span>}
				<code
					className="stream-tool-name"
					data-command={SymbolIcon === SquareTerminal || undefined}
					data-find-id={transcriptFieldId(rowKey, 'tool-title')}
				>
					{prefix && <span className="stream-tool-prefix">{prefix}</span>}
					{title.slice(prefix.length)}
				</code>
			</span>
			<span
				className={
					finished || (running && verb) ? 'sr-only' : 'stream-tool-state'
				}
			>
				{state}
			</span>
			{foldable && <span className="stream-disclosure" aria-hidden="true" />}
		</React.Fragment>
	);
}

export function ToolGroupLabel({tools}: {tools: ToolItem[]}) {
	const kind = tools[0].toolKind;
	let label = `${tools.length} tool calls`;
	let GroupIcon = ListChecks;
	if (kind === 'read') {
		const paths = new Set<string>();
		for (const tool of tools) {
			const locations = tool.details?.locations;
			if (locations?.length !== 1 || tool.title.startsWith('list_directory:'))
				break;
			paths.add(locations[0].projectFile?.path ?? locations[0].path);
		}
		label =
			paths.size === tools.length
				? `Read ${paths.size} files`
				: `${tools.length} reads`;
		GroupIcon = Files;
	} else if (kind === 'execute') {
		label = `Ran ${tools.length} commands`;
		GroupIcon = SquareTerminal;
	} else if (kind === 'search') {
		label = `${tools.length} searches`;
		GroupIcon = Search;
	}
	return (
		<React.Fragment>
			<GroupIcon size={15} strokeWidth={1.75} aria-hidden="true" />
			{label}
			<span className="stream-disclosure" aria-hidden="true" />
		</React.Fragment>
	);
}
