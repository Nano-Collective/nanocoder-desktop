import {
	BookOpen,
	FileDiff,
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

function toolAction(item: ToolItem) {
	const match = /^([a-z_]+):\s+(?=\S)/u.exec(item.title);
	const name = match && names.get(match[1]);
	return {kind: name || item.toolKind, prefix: name ? match[0] : ''};
}

export function isLookup(item: ToolItem) {
	if (
		item.delegation ||
		!['completed', 'in_progress', 'failed'].includes(item.status)
	)
		return false;
	const {kind} = toolAction(item);
	if (kind === 'search') return true;
	if (!item.approvalOnly && !item.id.startsWith('subagent:')) return false;
	return (
		kind === 'read' ||
		kind === 'list_directory' ||
		/^git_diff\b/u.test(item.title)
	);
}

function lookupLabel(item: ToolItem): [LucideIcon, string] {
	if (/^git_diff\b/u.test(item.title)) return [FileDiff, 'Review changes'];
	if (/^find_files(?:\s|$)/u.test(item.title)) return [Search, 'Find files'];
	const {kind, prefix} = toolAction(item);
	const [Icon, verb] = actions.get(kind ?? '') ?? [Search, 'Search'];
	const target = item.title.slice(prefix.length);
	return [
		Icon,
		target.toLowerCase().startsWith(verb.toLowerCase() + ' ')
			? target
			: verb + ' ' + target,
	];
}

export function LookupGroup({
	tools,
	live,
	reveal,
	children,
}: {
	tools: ToolItem[];
	live: boolean;
	reveal: boolean;
	children: () => React.ReactNode;
}) {
	const [expanded, setExpanded] = React.useState(false);
	const latest = tools[tools.length - 1];
	const [Icon, label] = lookupLabel(latest);
	const failed = tools.filter(tool => tool.status === 'failed').length;
	const searches = tools.every(tool => toolAction(tool).kind === 'search');
	return (
		<li className="stream-tool-group">
			<details
				open={reveal || expanded}
				onToggle={event => setExpanded(event.currentTarget.open)}
			>
				<summary>
					<Icon size={15} strokeWidth={1.75} aria-hidden="true" />
					{live && (
						<span className="stream-lookup" key={latest.id} title={label}>
							{label}
						</span>
					)}
					{tools.length > 1 && (
						<span className="stream-lookup-count">
							{tools.length} {searches ? 'searches' : 'calls'}
						</span>
					)}
					{failed > 0 && (
						<span className="stream-lookup-failed">{failed} failed</span>
					)}
					<span className="stream-disclosure" aria-hidden="true" />
				</summary>
				{(expanded || reveal) && <ol>{children()}</ol>}
			</details>
		</li>
	);
}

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
	const {kind, prefix} = toolAction(item);
	const action = actions.get(kind ?? '');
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
			? item.details?.output || item.details?.content?.length
				? 'approved · output received'
				: 'approved · execution result not reported'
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
