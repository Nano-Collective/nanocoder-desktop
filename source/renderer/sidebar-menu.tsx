import {ListFilter} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import type {ProjectInfo} from '@/shared/ipc';

export function SidebarMenu({
	label,
	trigger,
	children,
	className,
	active,
	disabled,
}: {
	label: string;
	trigger: React.ReactNode;
	children: React.ReactNode;
	className?: string;
	active?: boolean;
	disabled?: boolean;
}) {
	const id = React.useId();
	return (
		<>
			<button
				type="button"
				className={className}
				aria-label={label}
				title={label}
				data-active={active}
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
							?.focus();
				}}
				onClick={event => {
					if (event.target instanceof Element && event.target.closest('button'))
						event.currentTarget.hidePopover();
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
					<Icon name="collapse" size={14} />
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
	'waiting-approval': 'Approval',
	draft: 'Draft',
	failed: 'Failed',
	interrupted: 'Interrupted',
	Snoozed: 'Snoozed',
	Settled: 'Settled',
};

export type SidebarStatus = keyof typeof statuses;

export function SidebarFilter({
	projects,
	project,
	status,
	onProject,
	onStatus,
	onAdd,
	reason,
}: {
	projects: ProjectInfo[];
	project?: ProjectInfo;
	status: SidebarStatus;
	onProject(id: string): void;
	onStatus(status: SidebarStatus): void;
	onAdd?(): void;
	reason?: string;
}) {
	return (
		<SidebarMenu
			label="Filter by project or status"
			active={!!project || !!status}
			trigger={<ListFilter size={19} aria-hidden />}
		>
			<label>
				Project
				<select
					value={project?.id ?? ''}
					onChange={e => onProject(e.target.value)}
				>
					<option value="">All projects</option>
					{projects.map(item => (
						<option key={item.id} value={item.id}>
							{item.displayName}
						</option>
					))}
				</select>
			</label>
			<label>
				Status
				<select
					value={status}
					onChange={e => onStatus(e.target.value as SidebarStatus)}
				>
					{Object.entries(statuses).map(([value, text]) => (
						<option key={value} value={value}>
							{text}
						</option>
					))}
				</select>
			</label>
			{onAdd && (
				<button
					type="button"
					disabled={!!reason}
					title={reason}
					onClick={onAdd}
				>
					<Icon name="folderAdd" /> Add folder…
				</button>
			)}
			<button
				type="button"
				onClick={() => {
					onProject('');
					onStatus('');
				}}
			>
				Clear filters
			</button>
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
