import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import {
	compactAge,
	threadGroups,
	threadStateLabel,
} from '@/renderer/thread-rail-model';
import {Button} from '@/renderer/ui';
import {useProjectIds} from '@/renderer/use-projects';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

interface ProjectSwitchProps {
	tasks?: React.ReactNode;
	onSearch?(opener: HTMLElement): void;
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
	children?: React.ReactNode;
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

export function ProjectSwitch(props: ProjectSwitchProps): React.ReactElement {
	const preferences = useSidebarPreferences();
	const {ids: pins, update} = useProjectIds('pinned-projects');
	const manage = React.useRef<HTMLButtonElement>(null);
	const standaloneActive = props.selected?.scope === 'standalone';
	const activeFolder =
		props.selected?.scope !== 'standalone' ? props.selected : undefined;
	const folderProjects = activeFolder
		? [
				activeFolder,
				...(props.projects ?? []).filter(
					p => p.scope !== 'standalone' && p.id !== activeFolder.id,
				),
			]
		: standaloneActive
			? (props.projects ?? []).filter(p => p.scope !== 'standalone')
			: [];
	folderProjects.sort(
		(a, b) =>
			Number(pins.includes(b.id)) - Number(pins.includes(a.id)) ||
			a.createdAt.localeCompare(b.createdAt) ||
			a.id.localeCompare(b.id),
	);
	const visibleProjects = folderProjects.filter(
		project => !props.hidden?.includes(project.id),
	);
	return (
		<section className="project-navigation" aria-label="projects">
			<Button
				className="thread-new"
				data-region-focus-target={standaloneActive ? '' : undefined}
				disabled={!props.selected || props.pending}
				title={
					!props.selected
						? 'select a project first'
						: 'New thread (' + props.shortcut + ')'
				}
				aria-label="new thread"
				aria-keyshortcuts={props.ariaShortcut}
				keyHint={props.shortcut}
				onClick={props.onNew}
			>
				<Icon name="newThread" size={18} /> <span>New thread</span>
			</Button>

			<div className="rail-links">
				{props.onSearch && (
					<button
						className="sidebar-link"
						type="button"
						title="Search"
						aria-label="Search"
						onClick={event => props.onSearch?.(event.currentTarget)}
					>
						<Icon name="search" size={18} />
						<span>Search</span>
					</button>
				)}
				{props.selected && props.onAddFolder && (
					<button
						type="button"
						className="projects-open-folder"
						data-empty={visibleProjects.length === 0 || undefined}
						aria-label="Open a project folder"
						title={props.addFolderReason ?? 'Open a project folder'}
						disabled={props.addFolderReason !== undefined}
						onClick={props.onAddFolder}
					>
						<span className="project-folder-mark">
							<Icon name="folderOpen" size={18} />
						</span>
						<span>Open a project folder</span>
					</button>
				)}

				<button
					className="sidebar-link"
					type="button"
					data-archives=""
					title="Archived threads"
					aria-label={
						standaloneActive
							? 'Archived standalone threads'
							: 'Archived threads'
					}
					disabled={!props.selected || props.pending}
					onClick={event => props.onArchives(event.currentTarget)}
				>
					<Icon name="archive" size={18} />
					<span>Archived threads</span>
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
					onClick={event => props.onOpen(event.currentTarget)}
				>
					<Icon name="project" />
				</button>
			</div>
			<div className="workspace-list">
				<div className="projects-heading">
					<h2>Workspaces</h2>
					{props.onSearch && (
						<button
							type="button"
							title="Search threads and commands"
							aria-label="Search threads and commands"
							onClick={event => props.onSearch?.(event.currentTarget)}
						>
							<Icon name="commands" />
						</button>
					)}
					{props.tasks}
					{props.onAddFolder && (
						<button
							type="button"
							className="projects-add"
							aria-label="Add a project folder"
							title={props.addFolderReason ?? 'Add a project folder'}
							disabled={props.addFolderReason !== undefined}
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
						onClick={event => props.onOpen(event.currentTarget)}
					>
						<Icon name="manage" />
					</button>
				</div>

				{standaloneActive ? (
					<section
						className="standalone-section"
						aria-label="Standalone threads"
					>
						<div className="threads-heading">
							<h2>Threads</h2>
							{props.standaloneCount !== undefined &&
								props.standaloneCount > 0 && (
									<span className="threads-count">{props.standaloneCount}</span>
								)}
						</div>
						<div className="standalone-threads">{props.children}</div>
					</section>
				) : (
					props.standalone && (
						<StandalonePreview
							standalone={props.standalone}
							pending={props.pending}
							onOpen={id => props.onOpenStandalone?.(id)}
						/>
					)
				)}
				{!props.selected && <ProjectRow {...props} active />}
				{visibleProjects.map(project => {
					const active = activeFolder?.id === project.id;
					const pinned = pins.includes(project.id);
					return (
						<ProjectRow
							{...props}
							key={project.id}
							active={active}
							selected={project}
							pinned={pinned}
							onPin={() => update(project.id, !pinned)}
							remove={() => {
								update(project.id, false);
								props.onHide?.(project.id);
								manage.current?.focus();
							}}
						/>
					);
				})}
			</div>
		</section>
	);
}

function useProjectThreadPreview(projectId: string, checkArchived = false) {
	const [rows, setRows] = React.useState<ThreadInfo[] | null>(null);
	const [hasArchived, setHasArchived] = React.useState(false);
	React.useEffect(() => {
		let disposed = false;
		let sequence = 0;
		setRows(null);
		setHasArchived(false);
		const load = async () => {
			const request = ++sequence;
			const [active, archived] = await Promise.all([
				window.desktop.listThreads({
					projectId,
					archiveState: 'active',
				}),
				checkArchived
					? window.desktop.listThreads({
							projectId,
							archiveState: 'archived',
						})
					: Promise.resolve(null),
			]);
			if (disposed || request !== sequence) return;
			setRows(active.ok ? active.value : []);
			setHasArchived(Boolean(archived?.ok && archived.value.length > 0));
		};
		void load();
		const unsubscribe = window.desktop.onProjectEvent(event => {
			if (
				event.projectId === projectId &&
				(event.type === 'thread' || event.type === 'thread-removed')
			)
				void load();
		});
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [projectId, checkArchived]);
	return {rows, hasArchived};
}

function StandalonePreview({
	standalone,
	pending,
	onOpen,
}: {
	standalone: ProjectInfo;
	pending: boolean;
	onOpen(threadId: string): void;
}) {
	const {rows, hasArchived} = useProjectThreadPreview(standalone.id, true);
	const [all, setAll] = React.useState(false);
	const now = new Date();
	const chats = threadGroups(standalone.id, rows ?? [], now).flatMap(
		group => group.threads,
	);
	if (chats.length === 0 && !hasArchived) return null;
	return (
		<section className="standalone-section" aria-label="Standalone threads">
			<div className="threads-heading">
				<h2>Threads</h2>
				{chats.length > 0 && (
					<span className="threads-count">{chats.length}</span>
				)}
				<button
					type="button"
					className="threads-archives"
					aria-label="Archived standalone threads"
					title="Archived standalone threads"
					disabled={pending}
					onClick={() => onOpen('archives')}
				>
					<Icon name="archive" size={14} />
				</button>
			</div>
			{chats.length > 0 && (
				<div className="standalone-threads">
					<ol className="thread-list">
						{chats.slice(0, all ? undefined : 5).map(chat => (
							<li key={chat.id} className="thread-row">
								<button
									type="button"
									className="thread-open"
									disabled={pending}
									aria-label={`Open ${chat.title} · ${threadStateLabel(chat.runState)}`}
									title={`${chat.title} · ${threadStateLabel(chat.runState)}`}
									onClick={() => onOpen(chat.id)}
								>
									<span className="thread-copy">
										<span
											className="thread-title"
											data-run-state={chat.runState}
										>
											{chat.title}
										</span>
									</span>
									<time className="thread-age" dateTime={chat.lastActivityAt}>
										{compactAge(chat.lastActivityAt, now)}
									</time>
								</button>
							</li>
						))}
					</ol>
					{chats.length > 5 && (
						<button
							type="button"
							className="standalone-more"
							onClick={() => setAll(!all)}
						>
							{all ? 'Show less' : 'Show more'}
						</button>
					)}
				</div>
			)}
		</section>
	);
}
function ProjectRow(
	props: ProjectSwitchProps & {
		active: boolean;
		pinned?: boolean;
		onPin?(): void;
		remove?(): void;
	},
) {
	const project = props.selected;
	const [preview, setPreview] = React.useState(false);
	const expanded = props.active ? props.expanded : preview;
	const toggle = props.active
		? props.onToggle
		: () => setPreview(value => !value);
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
						<Icon name={project && expanded ? 'folderOpen' : 'project'} />
					</span>
					{props.pinned && <Icon name="pin" size={12} />}
					<span className="project-switch-name">
						{props.selected?.displayName ?? 'Choose a project'}
					</span>
				</button>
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
							disabled={missing || props.pending}
							onClick={create}
						>
							<Icon name="newThread" size={15} />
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
			{props.active
				? expanded && props.children
				: preview &&
					project && (
						<ProjectPreview
							project={project}
							choose={choose}
							pending={props.pending}
						/>
					)}
		</div>
	);
}
function ProjectPreview({
	project,
	choose,

	pending,
}: {
	project: ProjectInfo;
	choose: (id: string) => void;

	pending: boolean;
}) {
	const {rows} = useProjectThreadPreview(project.id);
	const [all, setAll] = React.useState(false);
	const chats = threadGroups(project.id, rows ?? [], new Date()).flatMap(
		group => group.threads,
	);
	return (
		<div className="project-preview">
			{!rows && <span>Loading…</span>}
			{chats.slice(0, all ? undefined : 5).map(chat => (
				<button
					key={chat.id}
					type="button"
					disabled={pending}
					aria-label={'Open ' + chat.title + ' in ' + project.displayName}
					aria-description={threadStateLabel(chat.runState)}
					title={`${chat.title} · ${threadStateLabel(chat.runState)}`}
					onClick={() => choose(chat.id)}
				>
					<span className="thread-title" data-run-state={chat.runState}>
						{chat.title}
					</span>
				</button>
			))}
			{chats.length > 5 && (
				<button type="button" onClick={() => setAll(!all)}>
					{all ? 'Show less' : 'Show more'}
				</button>
			)}
		</div>
	);
}
