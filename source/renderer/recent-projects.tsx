import {AlarmClock, CircleCheck, LoaderCircle} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {
	filterLabel,
	SidebarFilter,
	type SidebarStatus,
} from '@/renderer/sidebar-menu';
import type {SidebarRow} from '@/renderer/sidebar-organisation';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import {useProjectIds} from '@/renderer/use-projects';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';
import type {ProjectInfo} from '@/shared/ipc';

interface ProjectSwitchProps {
	sidebar?: SidebarThreads;
	searchShortcut?: string;
	onSearch?(opener: HTMLElement): void;
	scope?: ProjectInfo;
	onScope?(id: string): void;
	onCompose?(): void;
	selected: ProjectInfo | undefined;
	standalone?: ProjectInfo | null;
	standaloneCount?: number;
	onOpenStandalone?(threadId?: string): void;
	expanded: boolean;
	pending: boolean;
	importReady: boolean;
	projects?: ProjectInfo[];
	hidden?: string[];
	onHide?(id: string): void;
	children?:
		| React.ReactNode
		| ((rows: SidebarRow[], flat: boolean) => React.ReactNode);
	onChoose?(project: ProjectInfo, action?: string): void;
	shortcut: string;
	ariaShortcut?: string;
	onToggle(): void;
	onNew(): void;
	onFiles(): void;
	onImport(opener: HTMLElement): void;
	onArchives(opener: HTMLElement): void;
	onOpen(opener: HTMLElement): void;
	onAddFolder?(): void;
	addFolderReason?: string;
}

function Shelf({
	name,
	rows,
	children,
	filtered,
}: {
	name: 'Working' | 'Snoozed' | 'Settled';
	rows: SidebarRow[];
	children: (items: SidebarRow[]) => React.ReactNode;
	filtered: boolean;
}) {
	const [open, setOpen] = React.useState(name === 'Working');
	if (!rows.length) return null;
	const expanded = filtered || open;
	const Mark =
		name === 'Working'
			? LoaderCircle
			: name === 'Settled'
				? CircleCheck
				: AlarmClock;
	return (
		<div className="thread-shelf">
			<button
				type="button"
				aria-expanded={expanded}
				disabled={filtered}
				onClick={() => setOpen(!open)}
			>
				<Mark size={16} aria-hidden />
				{name}
				<span>{rows.length}</span>
				<Icon name={expanded ? 'collapse' : 'expand'} size={14} />
			</button>
			{children(expanded ? rows : rows.filter(row => row.selected))}
		</div>
	);
}

export function ProjectSwitch(props: ProjectSwitchProps): React.ReactElement {
	const preferences = useSidebarPreferences();
	const {ids: pins, update} = useProjectIds('pinned-projects');
	const manage = React.useRef<HTMLButtonElement>(null);
	const [status, setStatus] = React.useState<SidebarStatus>('');
	const [standaloneOpen, setStandaloneOpen] = React.useState(true);
	const {sidebar, standalone, selected} = props;
	const standaloneActive = selected?.scope === 'standalone';
	const projects = sidebar?.projects ?? props.projects ?? [];
	const activeFolder = !standaloneActive ? selected : undefined;
	const folders = selected
		? [
				...(activeFolder ? [activeFolder] : []),
				...projects.filter(
					p => p.scope !== 'standalone' && p.id !== activeFolder?.id,
				),
			]
				.filter(p => !props.hidden?.includes(p.id))
				.sort(
					(a, b) =>
						Number(pins.includes(b.id)) - Number(pins.includes(a.id)) ||
						a.createdAt.localeCompare(b.createdAt) ||
						a.id.localeCompare(b.id),
				)
		: [];
	const target = props.scope;
	const setFilter = (id: string) => props.onScope?.(id);
	const reset = () => {
		setFilter('');
		setStatus('');
	};
	const flat = preferences.view === 'Threads';
	const working = flat && preferences.working;
	const filtered = filterLabel(target, status);
	const matches = (row: SidebarRow) =>
		(!target || row.thread.projectId === target.id) &&
		(!status ||
			status === row.thread.runState ||
			status === row.section ||
			(status === 'draft' && row.unsent));
	const all = (sidebar?.rows ?? []).filter(
		({thread, unsent, selected, mark}) =>
			thread.runState !== 'new' ||
			thread.title !== 'new thread' ||
			mark.pinned ||
			(unsent && (!selected || status === 'draft')),
	);
	const rows = all.filter(matches);
	const outside = all.filter(
		row => !matches(row) && row.thread.runState === 'waiting-approval',
	);
	const pinned = rows.filter(row => row.section === 'Pinned');
	const active = rows.filter(
		row => row.section === 'Active' || (!working && row.section === 'Working'),
	);
	const personal = active.filter(
		row => row.thread.projectId === standalone?.id,
	);
	const count = props.standaloneCount ?? personal.length;
	const render = (items: SidebarRow[], showProject = true) =>
		typeof props.children === 'function'
			? items.length
				? props.children(items, showProject)
				: null
			: props.children;
	const archives = standaloneActive
		? 'Archived standalone threads'
		: 'Archived threads';
	const heading = pinned.length
		? 'Pinned'
		: flat
			? 'Active'
			: folders.length
				? 'Folders'
				: 'Workspaces';
	const empty = folders.length === 0;
	return (
		<section className="project-navigation" aria-label="projects">
			<div className="rail-links">
				<button
					type="button"
					className="sidebar-link"
					title="Search threads and commands"
					aria-label="Search"
					onClick={event => props.onSearch?.(event.currentTarget)}
				>
					<Icon name="search" size={17} />
					<span>Search</span>
					<kbd>{props.searchShortcut}</kbd>
				</button>
				<SidebarFilter
					projects={projects}
					project={target}
					status={status}
					onProject={setFilter}
					onStatus={setStatus}
					onAdd={props.onAddFolder}
					reason={props.addFolderReason}
				/>
				<button
					type="button"
					className="thread-new"
					data-region-focus-target={standaloneActive || flat ? '' : undefined}
					disabled={
						!selected || props.pending || target?.availability === 'missing'
					}
					title={
						target
							? 'New thread in ' + target.displayName
							: 'New thread (' + props.shortcut + ')'
					}
					aria-label="new thread"
					aria-keyshortcuts={props.ariaShortcut}
					onClick={props.onCompose ?? props.onNew}
				>
					<Icon name="newThread" size={18} />
					<kbd className="overlay-sr-only">{props.shortcut}</kbd>
				</button>
				<button
					type="button"
					className="sidebar-link"
					data-archives=""
					title={archives}
					aria-label={archives}
					disabled={!selected || props.pending}
					onClick={e => props.onArchives(e.currentTarget)}
				>
					<Icon name="archive" />
				</button>
			</div>
			<div className="rail-shortcuts">
				<button
					type="button"
					aria-label="Show threads"
					title="Show threads"
					onClick={() => preferences.setMode('expanded')}
				>
					<Icon name="threads" />
				</button>
				<button
					type="button"
					aria-label="Manage projects"
					title="Manage projects"
					onClick={e => props.onOpen(e.currentTarget)}
				>
					<Icon name="project" />
				</button>
			</div>
			<div className="workspace-list">
				{filtered && (
					<button
						type="button"
						className="sidebar-chip"
						aria-label="Clear filters"
						onClick={reset}
					>
						<span>{filtered}</span>
						<Icon name="close" size={14} />
					</button>
				)}
				{outside.length > 0 && (
					<button
						className="sidebar-attention"
						type="button"
						onClick={() => {
							setFilter('');
							setStatus('waiting-approval');
						}}
					>
						<Icon name="mode" />
						Approval outside filter · {outside.length}
					</button>
				)}
				<div className="projects-heading">
					<h2>
						{heading}
						{pinned.length
							? ' · ' + pinned.length
							: flat
								? ' · ' + active.length
								: null}
					</h2>
					{standaloneActive && (
						<button
							className="sidebar-link"
							type="button"
							aria-label={archives}
							title={archives}
							disabled={props.pending}
							onClick={e => props.onArchives(e.currentTarget)}
						>
							<Icon name="archive" />
						</button>
					)}
					{props.onAddFolder && (
						<button
							type="button"
							className="projects-add"
							aria-label="Add a project folder"
							title={props.addFolderReason ?? 'Add a project folder'}
							disabled={!!props.addFolderReason}
							onClick={props.onAddFolder}
						>
							<Icon name="folderAdd" />
						</button>
					)}
					<button
						type="button"
						className="sidebar-manage"
						title="Manage projects"
						aria-label="Manage projects"
						ref={manage}
						onClick={e => props.onOpen(e.currentTarget)}
					>
						<Icon name="manage" />
					</button>
				</div>
				{selected && props.onAddFolder && (
					<button
						type="button"
						className="projects-open-folder"
						data-empty={empty || !!props.addFolderReason || undefined}
						aria-label="Open a project folder"
						title={props.addFolderReason ?? 'Open a project folder'}
						disabled={!!props.addFolderReason}
						onClick={props.onAddFolder}
					>
						<Icon name="folderOpen" />
						Open a project folder
					</button>
				)}
				{pinned.length > 0 && render(pinned)}
				{!selected && <ProjectRow {...props} active rows={[]} />}
				{flat ? (
					<>
						{pinned.length > 0 && (
							<h2 className="active-heading">Active · {active.length}</h2>
						)}
						{render(active)}
					</>
				) : (
					<>
						{folders.map(project => {
							const items = active.filter(
								item => item.thread.projectId === project.id,
							);
							if (
								(target && project.id !== target.id) ||
								(status && !items.length)
							)
								return null;
							const pin = pins.includes(project.id);
							return (
								<ProjectRow
									{...props}
									key={project.id}
									rows={items}
									active={activeFolder?.id === project.id}
									selected={project}
									pinned={pin}
									forceOpen={!!filtered}
									onPin={() => update(project.id, !pin)}
									remove={() => {
										update(project.id, false);
										props.onHide?.(project.id);
										manage.current?.focus();
									}}
								/>
							);
						})}
						{standalone &&
							(!target || target.id === standalone.id) &&
							(count > 0 || (folders.length > 0 && !status)) && (
								<section
									className="standalone-section"
									aria-label="Standalone threads"
								>
									<div className="project-navigation-row">
										<button
											type="button"
											className="project-other"
											aria-expanded={standaloneOpen}
											onClick={() => setStandaloneOpen(!standaloneOpen)}
										>
											<Icon name="thread" />
											Standalone
											{!!count && (
												<span className="threads-count">{count}</span>
											)}
											<Icon
												name={standaloneOpen ? 'collapse' : 'expand'}
												size={14}
											/>
										</button>
										{!standaloneActive && (
											<button
												className="project-actions"
												type="button"
												title="Archived standalone threads"
												aria-label="Archived standalone threads"
												disabled={props.pending}
												onClick={() => props.onOpenStandalone?.('archives')}
											>
												<Icon name="archive" />
											</button>
										)}
										<button
											type="button"
											className="project-compose"
											aria-label="New thread in Standalone"
											title="New thread in Standalone"
											disabled={props.pending}
											onClick={
												standaloneActive
													? props.onNew
													: () => props.onOpenStandalone?.('new')
											}
										>
											<Icon name="plus" />
										</button>
									</div>
									{render(
										standaloneOpen
											? personal
											: personal.filter(
													item =>
														item.selected ||
														item.thread.runState === 'waiting-approval',
												),
										false,
									)}
								</section>
							)}
					</>
				)}
				{filtered && !rows.length && (
					<p className="sidebar-empty">No matching threads.</p>
				)}
				<div className="thread-shelves">
					{(['Working', 'Snoozed', 'Settled'] as const).map(
						name =>
							(name !== 'Working' || working) && (
								<Shelf
									name={name}
									key={name}
									filtered={!!status}
									rows={rows.filter(row => row.section === name)}
								>
									{render}
								</Shelf>
							),
					)}
				</div>
				{sidebar && <SidebarUndo sidebar={sidebar} />}
			</div>
		</section>
	);
}

export function SidebarUndo({sidebar}: {sidebar: SidebarThreads}) {
	const {undo} = sidebar;
	if (!undo.length) return null;
	return (
		<div className="sidebar-undo" role="status">
			<span>
				{undo.length === 1 ? '1 thread moved' : undo.length + ' threads moved'}
			</span>
			<button type="button" onClick={() => sidebar.reopen(undo)}>
				Undo
			</button>
			<button type="button" aria-label="Dismiss undo" onClick={sidebar.dismiss}>
				<Icon name="close" size={14} />
			</button>
		</div>
	);
}
function ProjectRow(
	props: ProjectSwitchProps & {
		active: boolean;
		rows: SidebarRow[];
		forceOpen?: boolean;
		pinned?: boolean;
		onPin?(): void;
		remove?(): void;
	},
) {
	const project = props.selected;
	const [preview, setPreview] = React.useState<boolean>();
	const expanded = props.active
		? props.expanded
		: (preview ?? !!props.forceOpen);
	const toggle = props.active ? props.onToggle : () => setPreview(!expanded);
	const verb = expanded ? 'Collapse' : 'Expand';
	const missing = project?.availability === 'missing';
	const choose = (action?: string) => {
		if (project) props.onChoose?.(project, action);
	};
	const create = props.active ? props.onNew : () => choose('new');
	const label = props.active
		? 'Project actions'
		: 'Actions for ' + project?.displayName;
	const trigger = React.useRef<HTMLButtonElement>(null);
	const menu = React.useRef<HTMLDivElement>(null);
	const id = React.useId();
	const [open, setOpen] = React.useState(false);
	const items = () =>
		Array.from(
			menu.current?.querySelectorAll<HTMLButtonElement>(
				'button:not(:disabled)',
			) ?? [],
		);
	const show = (last = false) => {
		menu.current?.showPopover();
		setOpen(true);
		items()
			.at(last ? -1 : 0)
			?.focus();
	};
	const dismiss = () => {
		menu.current?.hidePopover();
		setOpen(false);
		trigger.current?.focus();
	};
	const actions = [
		{
			label: 'New thread',
			icon: 'newThread',
			run: create,
			disabled: props.pending || missing,
		},
		...(props.onPin
			? [
					{
						label: props.pinned ? 'Unpin' : 'Pin',
						icon: props.pinned ? ('unpin' as const) : ('pin' as const),
						run: props.onPin,
						disabled: false,
					},
				]
			: []),
		...(props.active
			? [
					{
						label: 'Browse files',
						icon: 'files' as const,
						run: props.onFiles,
						disabled: !props.selected?.trusted,
					},
					{
						label: 'Import saved sessions…',
						icon: 'import' as const,
						run: () => trigger.current && props.onImport(trigger.current),
						disabled: !props.importReady,
					},
				]
			: [
					{
						label: missing ? 'Locate folder…' : 'Open project',
						icon: 'folderOpen' as const,
						run: () => choose(),
						disabled: props.pending,
					},
				]),
		{
			label: 'Archived threads',
			icon: 'archive',
			disabled: props.pending || missing,
			run: () => {
				if (!props.active) choose('archives');
				else if (trigger.current) props.onArchives(trigger.current);
			},
		},
		{
			label: 'Remove from sidebar',
			icon: 'remove',
			run: () => props.remove?.(),
			disabled: false,
		},
	] as const;
	return (
		<div className="project-group">
			<div
				className="project-navigation-row"
				onContextMenu={event => {
					if (!props.selected) return;
					event.preventDefault();
					show();
				}}
			>
				<button
					type="button"
					className={props.active ? 'project-switch' : 'project-other'}
					aria-label={
						!project
							? undefined
							: props.active
								? `${verb} project threads for ${project.displayName}`
								: `${verb} ${project.displayName} chats`
					}
					aria-expanded={project ? expanded : undefined}
					data-region-focus-target={props.active ? '' : undefined}
					aria-describedby={props.selected ? id + '-root' : undefined}
					aria-haspopup={!project ? 'dialog' : undefined}
					onClick={event =>
						project ? toggle() : props.onOpen(event.currentTarget)
					}
					onKeyDown={event => {
						if (props.selected && event.shiftKey && event.key === 'F10') {
							event.preventDefault();
							show();
						}
					}}
				>
					<span className="project-folder-mark">
						<Icon name={project && expanded ? 'folderOpen' : 'folder'} />
					</span>
					{props.pinned && <Icon name="pin" size={12} />}
					<span className="project-switch-name">
						{props.selected?.displayName ?? 'Choose a project'}
					</span>
					{project && (
						<Icon name={expanded ? 'collapse' : 'expand'} size={14} />
					)}
				</button>
				{props.selected && (
					<span className="folder-count" aria-hidden="true">
						{props.rows.length || ''}
					</span>
				)}
				{props.selected && (
					<>
						<span
							id={id + '-root'}
							className={
								props.active
									? 'overlay-sr-only project-switch-root'
									: 'overlay-sr-only'
							}
						>
							{props.selected.canonicalRoot}
						</span>
						<button
							type="button"
							className="project-actions"
							ref={trigger}
							aria-label={label}
							aria-haspopup="menu"
							aria-expanded={open}
							aria-controls={id}
							onClick={() => (open ? dismiss() : show())}
							onKeyDown={event => {
								if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')
									return;
								event.preventDefault();
								show(event.key === 'ArrowUp');
							}}
						>
							<Icon name="more" />
						</button>
						<button
							type="button"
							className="project-compose"
							aria-label={'New thread in ' + project?.displayName}
							title={'New thread in ' + project?.displayName}
							disabled={missing || props.pending}
							onClick={create}
						>
							<Icon name="plus" size={16} />
						</button>
						<div
							id={id}
							ref={menu}
							popover="auto"
							role="menu"
							aria-label={label}
							className="project-menu"
							onToggle={event =>
								setOpen(event.currentTarget.matches(':popover-open'))
							}
							onKeyDown={event => {
								const entries = items();
								const index = entries.indexOf(
									document.activeElement as HTMLButtonElement,
								);
								switch (event.key) {
									case 'Tab':
										dismiss();
										return;
									case 'Escape':
										dismiss();
										break;
									case 'End':
										entries.at(-1)?.focus();
										break;
									case 'Home':
										entries[0]?.focus();
										break;
									case 'ArrowUp':
										entries[
											(index - 1 + entries.length) % entries.length
										]?.focus();
										break;
									case 'ArrowDown':
										entries[(index + 1) % entries.length]?.focus();
										break;
									default:
										return;
								}
								event.preventDefault();
								event.stopPropagation();
							}}
						>
							{actions.map(action => (
								<button
									type="button"
									role="menuitem"
									tabIndex={-1}
									key={action.label}
									className={
										action.icon === 'remove' ? 'project-remove' : undefined
									}
									disabled={action.disabled}
									onClick={() => {
										dismiss();
										action.run();
									}}
								>
									<Icon name={action.icon} />
									{action.label}
								</button>
							))}
						</div>
					</>
				)}
			</div>
			{typeof props.children === 'function'
				? props.children(
						expanded
							? props.rows
							: props.rows.filter(
									item =>
										item.selected ||
										item.thread.runState === 'waiting-approval',
								),
						false,
					)
				: expanded && props.children}
		</div>
	);
}
