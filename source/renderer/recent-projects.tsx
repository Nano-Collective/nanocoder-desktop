import {
	CircleCheck,
	CircleDashed,
	Clock3,
	Columns2,
	Pin,
	SquarePen,
} from 'lucide-react';
import * as React from 'react';
import {CompactProjects} from '@/renderer/compact-projects';
import {Icon} from '@/renderer/icons';
import {ProjectIcon} from '@/renderer/project-icons';
import {CompactRail} from '@/renderer/shell-frame';
import {
	filterLabel,
	matchesStatus,
	SidebarFilter,
	SidebarMenu,
	type SidebarStatus,
	SidebarViewMenu,
} from '@/renderer/sidebar-menu';
import type {SidebarRow} from '@/renderer/sidebar-organisation';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import {useProjectIds} from '@/renderer/use-projects';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';
import type {ProjectInfo} from '@/shared/ipc';

interface ProjectSwitchProps {
	sidebar?: SidebarThreads;
	searchShortcut?: string;
	onThread?(id: string): void;
	onProjectSettings?(id: string | undefined, opener: HTMLElement): void;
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
	name: 'Working' | 'Snoozed' | 'Settled' | 'Pinned';
	rows: SidebarRow[];
	children: (items: SidebarRow[]) => React.ReactNode;
	filtered: boolean;
}) {
	const [open, setOpen] = React.useState(
		name === 'Working' || name === 'Pinned',
	);
	if (!rows.length) return null;
	const expanded = filtered || open;
	const Mark = {
		Working: CircleDashed,
		Pinned: Pin,
		Settled: CircleCheck,
		Snoozed: Clock3,
	}[name];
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
	const compact = React.useContext(CompactRail);
	const [folded, setFolded] = React.useState<string[]>([]);
	const [standaloneExpanded, setStandaloneExpanded] = React.useState<boolean>();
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
		matchesStatus(row, status);
	const untitled = ({thread, mark}: SidebarRow) =>
		thread.runState === 'new' && thread.title === 'new thread' && !mark.pinned;
	const candidates = (sidebar?.rows ?? []).filter(
		row => !untitled(row) || row.unsent,
	);
	const all = candidates.filter(
		row => !row.selected || status === 'draft' || !untitled(row),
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
	const empty = folders.length === 0;
	const standaloneOpen =
		standaloneExpanded ??
		(standaloneActive ||
			personal.some(row => row.unsent || row.indicator === 'waiting-approval'));
	const setAllGroups = (open: boolean) => {
		setFolded(open ? [] : folders.map(p => p.id));
		if (activeFolder && props.expanded !== open) props.onToggle();
		setStandaloneExpanded(open);
	};
	const expandAll = (open: boolean) => {
		preferences.setView('Projects');
		reset();
		setAllGroups(open);
	};
	const search = (
		<button
			type="button"
			className="sidebar-link"
			title="Search threads and commands"
			aria-label="Search"
			onClick={event => props.onSearch?.(event.currentTarget)}
		>
			<Icon name="search" size={compact ? 18 : 16} />
			{!compact && (
				<>
					<span>Search</span>
					<kbd>{props.searchShortcut?.replaceAll('+', ' ')}</kbd>
				</>
			)}
		</button>
	);
	if (compact)
		return (
			<section className="project-navigation" aria-label="projects">
				<div className="rail-links">{search}</div>
				<CompactProjects
					projects={standalone ? [...folders, standalone] : folders}
					active={selected}
					rows={all}
					now={sidebar?.now ?? new Date()}
					pending={props.pending}
					onThread={props.onThread}
					onProjectSettings={props.onProjectSettings}
					onNew={project => {
						if (project.id === selected?.id) props.onNew();
						else if (project.scope === 'standalone')
							props.onOpenStandalone?.('new');
						else props.onChoose?.(project, 'new');
					}}
					onExpand={() => {
						expandAll(true);
						preferences.setStep('expanded');
					}}
					onAddFolder={props.onAddFolder}
					addFolderReason={props.addFolderReason}
				/>
			</section>
		);
	return (
		<section className="project-navigation" aria-label="projects">
			<div className="projects-heading">
				<SidebarViewMenu />
				{props.onAddFolder && (
					<button
						type="button"
						className="projects-add"
						aria-label="Add a project folder"
						title={props.addFolderReason ?? 'Add a project folder'}
						disabled={!!props.addFolderReason}
						onClick={props.onAddFolder}
					>
						<Icon name="folderAdd" size={17} />
					</button>
				)}
				<SidebarMenu
					className="sidebar-manage"
					label="Project options"
					triggerRef={manage}
					trigger={<Icon name="more" size={17} />}
				>
					<button
						type="button"
						onClick={() => {
							if (manage.current) props.onOpen(manage.current);
						}}
					>
						<Icon name="project" />
						Manage projects
					</button>
					<button
						type="button"
						onClick={() => {
							if (manage.current)
								props.onProjectSettings?.(undefined, manage.current);
						}}
					>
						<Icon name="settings" />
						Project settings
					</button>
					<button type="button" onClick={() => expandAll(true)}>
						<Columns2 size={16} aria-hidden />
						Expand all folders
					</button>
					<button type="button" onClick={() => expandAll(false)}>
						<Icon name="folder" />
						Collapse all folders
					</button>
				</SidebarMenu>
			</div>
			<div className="rail-links">
				{search}
				<SidebarFilter
					projects={projects}
					project={target}
					status={status}
					onProject={id => {
						setFilter(id);
						if (id) setAllGroups(true);
					}}
					onStatus={next => {
						setStatus(next);
						if (next) setAllGroups(true);
					}}
					rows={candidates}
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
					<SquarePen size={17} aria-hidden />
					<kbd className="overlay-sr-only">{props.shortcut}</kbd>
				</button>
			</div>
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
						setAllGroups(true);
					}}
				>
					<Icon name="mode" />
					Approval outside filter · {outside.length}
				</button>
			)}
			<div className="workspace-list">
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
				<Shelf name="Pinned" rows={pinned} filtered={!!status}>
					{render}
				</Shelf>
				{!selected && <ProjectRow {...props} active rows={[]} />}
				{flat ? (
					<>
						{working && (
							<Shelf
								name="Working"
								rows={rows.filter(row => row.section === 'Working')}
								filtered={!!status}
							>
								{render}
							</Shelf>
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
									expanded={
										project.id === activeFolder?.id
											? props.expanded
											: !folded.includes(project.id)
									}
									onToggle={() => {
										if (project.id === activeFolder?.id) props.onToggle();
										else
											setFolded(previous =>
												previous.includes(project.id)
													? previous.filter(id => id !== project.id)
													: [...previous, project.id],
											);
									}}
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
											onClick={() => {
												setStandaloneExpanded(!standaloneOpen);
											}}
										>
											<ProjectIcon project={standalone} />
											Standalone
											<Icon
												name={standaloneOpen ? 'collapse' : 'expand'}
												size={14}
											/>
										</button>
										{!!count && <span className="threads-count">{count}</span>}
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
									{standaloneOpen && render(personal, false)}
								</section>
							)}
					</>
				)}
				{filtered && !rows.length && (
					<p className="sidebar-empty">No matching threads.</p>
				)}
				{(['Snoozed', 'Settled'] as const).map(name => (
					<Shelf
						name={name}
						key={name}
						filtered={!!status}
						rows={rows.filter(row => row.section === name)}
					>
						{render}
					</Shelf>
				))}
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
		pinned?: boolean;
		onPin?(): void;
		remove?(): void;
	},
) {
	const project = props.selected;
	const {expanded, onToggle: toggle} = props;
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
		...(props.onProjectSettings
			? [
					{
						label: 'Project settings',
						icon: 'settings' as const,
						run: () => {
							if (project && trigger.current)
								props.onProjectSettings?.(project.id, trigger.current);
						},
						disabled: false,
					},
				]
			: []),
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
					{project ? <ProjectIcon project={project} /> : <Icon name="folder" />}
					{props.pinned && <Icon name="pin" size={12} />}
					<span className="project-switch-name">
						{props.selected?.displayName ?? 'Choose a project'}
					</span>
					{project && (
						<Icon name={expanded ? 'collapse' : 'expand'} size={14} />
					)}
				</button>
				{props.selected && !expanded && (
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
			{expanded &&
				(typeof props.children === 'function'
					? props.children(props.rows, false)
					: props.children)}
		</div>
	);
}
