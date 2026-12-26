import {
	AlarmClock,
	CircleCheck,
	CircleDashed,
	CirclePause,
	CircleX,
	Folders,
	List,
	ListFilter,
	Pencil,
	ShieldAlert,
} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {ProjectIcon} from '@/renderer/project-icons';
import type {SidebarRow} from '@/renderer/sidebar-organisation';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import type {ProjectInfo} from '@/shared/ipc';

export function SidebarMenu({
	label,
	trigger,
	children,
	className,
	active,
	disabled,
	onDismiss,
	triggerRef,
	current,
	description,
	onContextMenu,
}: {
	label: string;
	trigger: React.ReactNode;
	children: React.ReactNode;
	className?: string;
	active?: boolean;
	disabled?: boolean;
	onDismiss?(): void;
	triggerRef?: React.Ref<HTMLButtonElement>;
	current?: boolean;
	description?: string;
	onContextMenu?: React.MouseEventHandler<HTMLButtonElement>;
}) {
	const id = React.useId();
	return (
		<>
			<button
				ref={triggerRef}
				type="button"
				className={className}
				aria-label={label}
				aria-description={description}
				onContextMenu={onContextMenu}
				title={label}
				data-active={active}
				aria-current={current ? 'page' : undefined}
				disabled={disabled}
				aria-haspopup="dialog"
				popoverTarget={id}
			>
				{trigger}
			</button>
			<div
				id={id}
				className="sidebar-popover"
				role="dialog"
				aria-label={label}
				popover="auto"
				onToggle={event => {
					if (event.newState === 'open')
						event.currentTarget
							.querySelector<HTMLElement>('button:enabled, select')
							?.focus({preventScroll: true});
					else onDismiss?.();
				}}
				onClick={event => {
					if (
						event.target instanceof Element &&
						event.target.closest('button:not([data-keep-open])')
					)
						event.currentTarget.hidePopover();
				}}
				onKeyDown={event => {
					if (!['ArrowDown', 'ArrowUp', 'End', 'Home'].includes(event.key))
						return;
					const buttons = Array.from(
						event.currentTarget.querySelectorAll<HTMLButtonElement>(
							'button:enabled',
						),
					);
					const index = buttons.indexOf(
						document.activeElement as HTMLButtonElement,
					);
					if (index < 0) return;
					event.preventDefault();
					const next =
						event.key === 'Home'
							? 0
							: event.key === 'End'
								? buttons.length - 1
								: (index +
										(event.key === 'ArrowUp' ? -1 : 1) +
										buttons.length) %
									buttons.length;
					buttons[next]?.focus();
				}}
			>
				{children}
			</div>
		</>
	);
}

export function SidebarViewMenu() {
	const {view, setView, working, setWorking} = useSidebarPreferences();
	return (
		<SidebarMenu
			className="sidebar-view"
			label={`Sidebar view: ${view}`}
			trigger={
				<>
					{view}
					<Icon name="collapse" size={15} />
				</>
			}
		>
			{(['Projects', 'Threads'] as const).map(item => (
				<button
					key={item}
					type="button"
					aria-pressed={view === item}
					onClick={() => setView(item)}
				>
					<Icon name={item === 'Projects' ? 'folder' : 'threads'} />
					{item}
					{view === item && <Icon name="check" />}
				</button>
			))}
			{view === 'Threads' && (
				<label>
					<input
						type="checkbox"
						checked={working}
						onChange={e => setWorking(e.target.checked)}
					/>
					Working section
				</label>
			)}
		</SidebarMenu>
	);
}

const statuses = {
	'': 'All statuses',
	running: 'Running',
	completed: 'Completed',
	'waiting-approval': 'Needs attention',
	failed: 'Failed',
	draft: 'Draft',
	interrupted: 'Interrupted',
	Snoozed: 'Snoozed',
	Settled: 'Settled',
};

export type SidebarStatus = keyof typeof statuses;

const statusIcons = {
	'': List,
	running: CircleDashed,
	completed: CircleCheck,
	'waiting-approval': ShieldAlert,
	failed: CircleX,
	draft: Pencil,
	interrupted: CirclePause,
	Snoozed: AlarmClock,
	Settled: CircleCheck,
};

export function matchesStatus(row: SidebarRow, status: SidebarStatus) {
	return (
		!status ||
		row.indicator === status ||
		row.thread.runState === status ||
		row.section === status ||
		(status === 'draft' && row.unsent)
	);
}

export function SidebarFilter({
	projects,
	project,
	status,
	onProject,
	onStatus,
	rows,
}: {
	projects: ProjectInfo[];
	project?: ProjectInfo;
	status: SidebarStatus;
	onProject(id: string): void;
	onStatus(status: SidebarStatus): void;
	rows: SidebarRow[];
}) {
	const [choosing, setChoosing] = React.useState(false);
	const selector = React.useRef<HTMLButtonElement>(null);
	const scoped = rows.filter(
		row => !project || row.thread.projectId === project.id,
	);
	return (
		<SidebarMenu
			className="sidebar-filter"
			label="Filter by project or status"
			active={!!project || !!status}
			trigger={<ListFilter size={18} aria-hidden />}
			onDismiss={() => setChoosing(false)}
		>
			<div className="sidebar-popover-heading">
				<strong>Filter threads</strong>
				<button type="button" aria-label="Close filter">
					<Icon name="close" />
				</button>
			</div>
			<div className="filter-label">Project</div>
			<button
				type="button"
				data-keep-open=""
				className="filter-project"
				ref={selector}
				aria-expanded={choosing}
				aria-label="Project"
				aria-description={project?.displayName ?? 'All projects'}
				onClick={() => setChoosing(!choosing)}
			>
				{project ? (
					<ProjectIcon project={project} />
				) : (
					<Folders size={16} aria-hidden />
				)}
				<span>{project?.displayName ?? 'All projects'}</span>
				<Icon name="collapse" size={14} />
			</button>
			{choosing ? (
				[undefined, ...projects].map(item => (
					<button
						key={item?.id ?? 'all'}
						type="button"
						data-keep-open=""
						aria-pressed={item?.id === project?.id}
						aria-description={
							item?.scope === 'project' ? item.canonicalRoot : undefined
						}
						onClick={() => {
							onProject(item?.id ?? '');
							setChoosing(false);
							selector.current?.focus();
						}}
					>
						{item ? (
							<ProjectIcon project={item} />
						) : (
							<Folders size={16} aria-hidden />
						)}
						<span>{item?.displayName ?? 'All projects'}</span>
						{item?.id === project?.id && <Icon name="check" size={14} />}
					</button>
				))
			) : (
				<>
					<div className="filter-label">Status</div>
					{(Object.keys(statuses) as SidebarStatus[]).map(value => {
						const Symbol = statusIcons[value];
						return (
							<button
								type="button"
								data-keep-open=""
								key={value}
								aria-pressed={value === status}
								data-status={value}
								onClick={() => onStatus(value)}
							>
								<Symbol size={15} aria-hidden />
								<span>{statuses[value]}</span>
								{value === status && <Icon name="check" size={14} />}
								<small aria-hidden>
									{scoped.filter(row => matchesStatus(row, value)).length}
								</small>
							</button>
						);
					})}
				</>
			)}
			<div className="popover-actions">
				<button
					type="button"
					onClick={() => {
						onProject('');
						onStatus('');
					}}
				>
					Clear filters
				</button>
				<button type="button" className="filter-done">
					Done
				</button>
			</div>
		</SidebarMenu>
	);
}

export function filterLabel(
	project: ProjectInfo | undefined,
	status: SidebarStatus,
) {
	return [project?.displayName, status && statuses[status]]
		.filter(Boolean)
		.join(' · ');
}
