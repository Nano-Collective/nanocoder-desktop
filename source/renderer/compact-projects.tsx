import {Folders, PanelLeft} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {ProjectIcon} from '@/renderer/project-icons';
import {SidebarMenu} from '@/renderer/sidebar-menu';
import type {SidebarRow} from '@/renderer/sidebar-organisation';
import {useSidebarPreferences} from '@/renderer/sidebar-preferences';
import {compactAge, threadStateLabel} from '@/renderer/thread-rail-model';
import type {ProjectInfo} from '@/shared/ipc';

interface CompactProps {
	projects: ProjectInfo[];
	active?: ProjectInfo;
	rows: SidebarRow[];
	now: Date;
	pending: boolean;
	onNew(project: ProjectInfo): void;
	onThread?(id: string): void;
	onProjectSettings?(id: string, opener: HTMLElement): void;
	onExpand(): void;
	onAddFolder?(): void;
	addFolderReason?: string;
}

export function CompactProjects(props: CompactProps) {
	const {navigation} = useSidebarPreferences();
	return (
		<div className="compact-projects">
			{navigation === 'picker' || !props.projects.length ? (
				<ProjectFlyout {...props} />
			) : (
				props.projects.map(project => (
					<ProjectFlyout {...props} key={project.id} project={project} />
				))
			)}
		</div>
	);
}

function ProjectFlyout({
	project,
	...props
}: CompactProps & {project?: ProjectInfo}) {
	const [choice, setChoice] = React.useState<string>();
	const current = project ?? props.projects.find(p => p.id === choice);
	const trigger = React.useRef<HTMLButtonElement>(null);
	const back = React.useRef<HTMLButtonElement>(null);
	const first = React.useRef<HTMLButtonElement>(null);
	const rows = current
		? props.rows.filter(
				row => row.thread.projectId === current.id && !row.quiet,
			)
		: [];
	React.useLayoutEffect(() => {
		if (!trigger.current?.matches(':has(+ :popover-open)')) return;
		if (choice) back.current?.focus();
		else first.current?.focus();
	}, [choice]);
	return (
		<SidebarMenu
			className="compact-project"
			label={project ? project.displayName + ' threads' : 'Projects'}
			description={
				project?.scope === 'project' ? project.canonicalRoot : undefined
			}
			onContextMenu={event => {
				event.preventDefault();
				event.currentTarget.click();
			}}
			current={!!project && project.id === props.active?.id}
			triggerRef={trigger}
			onDismiss={() => setChoice(undefined)}
			trigger={
				project ? (
					<ProjectIcon project={project} compact />
				) : (
					<Folders size={20} aria-hidden />
				)
			}
		>
			{current ? (
				<>
					<div className="sidebar-popover-heading">
						{!project && (
							<button
								type="button"
								data-keep-open=""
								ref={back}
								aria-label="Back to projects"
								onClick={() => setChoice(undefined)}
							>
								<Icon name="back" />
							</button>
						)}
						<ProjectIcon project={current} />
						<strong
							title={
								current.scope === 'project' ? current.canonicalRoot : undefined
							}
						>
							{current.displayName}
						</strong>
						{current.scope !== 'standalone' && (
							<button
								type="button"
								aria-label={'Project settings for ' + current.displayName}
								onClick={() => {
									if (trigger.current)
										props.onProjectSettings?.(current.id, trigger.current);
								}}
							>
								<Icon name="settings" />
							</button>
						)}
						<button
							type="button"
							aria-label={'New thread in ' + current.displayName}
							disabled={props.pending || current.availability === 'missing'}
							onClick={() => props.onNew(current)}
						>
							<Icon name="plus" />
						</button>
					</div>
					{rows.map(({thread, selected, indicator}) => (
						<button
							type="button"
							key={thread.id}
							className="compact-thread"
							aria-current={selected ? 'page' : undefined}
							aria-description={
								indicator === 'completed'
									? 'completed'
									: threadStateLabel(thread.runState)
							}
							disabled={props.pending}
							onClick={() => props.onThread?.(thread.id)}
						>
							<span>{thread.title}</span>
							<time dateTime={thread.lastActivityAt}>
								{compactAge(thread.lastActivityAt, props.now)}
							</time>
						</button>
					))}
					{!rows.length && <p className="sidebar-empty">No active threads.</p>}
					<div className="popover-actions">
						<button type="button" onClick={props.onExpand}>
							<PanelLeft size={15} aria-hidden />
							Show full sidebar
						</button>
					</div>
				</>
			) : (
				<>
					<div className="sidebar-popover-heading">
						<strong>Projects</strong>
					</div>
					{props.projects.map((item, i) => (
						<button
							key={item.id}
							ref={i === 0 ? first : undefined}
							type="button"
							data-keep-open=""
							onClick={() => setChoice(item.id)}
						>
							<ProjectIcon project={item} />
							<span>{item.displayName}</span>
							<Icon name="expand" size={14} />
						</button>
					))}
					<div className="popover-actions">
						<button
							type="button"
							disabled={!!props.addFolderReason}
							title={props.addFolderReason}
							onClick={props.onAddFolder}
						>
							<Icon name="folderAdd" />
							Open a folder
						</button>
					</div>
				</>
			)}
		</SidebarMenu>
	);
}
