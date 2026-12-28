import {ChevronRight, CirclePause, Pencil} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {ProjectIcon} from '@/renderer/project-icons';
import {retentionLabel} from '@/renderer/retention-notice';
import {compactAge, threadStateLabel} from '@/renderer/thread-rail-model';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';
import type {ThreadInfo} from '@/shared/ipc';
import type {RetentionWarning} from '@/shared/retention';

interface ThreadRailProps {
	sidebar?: SidebarThreads;
	label?: string;
	flat?: boolean;
	activeProjectId?: string | null;
	parents?: ReadonlyMap<string, string>;
	projectId: string | null;
	threads: readonly ThreadInfo[];
	activeThreadId: string | null;
	pending: boolean;
	now: Date;

	retention?: {hint: string; byThread: ReadonlyMap<string, RetentionWarning>};
	onActions?(threadId: string, opener: HTMLElement, offset?: number): void;
	onOpen(threadId: string): void;
}

export function ThreadRail(props: ThreadRailProps): React.ReactElement {
	const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
	const visible = props.threads.filter(
		t =>
			t.archiveState === 'active' &&
			(props.projectId === null || t.projectId === props.projectId),
	);
	const ids = new Set(visible.map(thread => thread.id));
	const children = new Map<string, ThreadInfo[]>();
	const nested = new Set<string>();
	for (const thread of visible) {
		const parent = props.parents?.get(thread.id);
		if (
			thread.id === props.activeThreadId ||
			thread.runState === 'waiting-approval' ||
			!parent ||
			!ids.has(parent) ||
			props.parents?.has(parent)
		)
			continue;
		const list = children.get(parent) ?? [];
		list.push(thread);
		children.set(parent, list);
		nested.add(thread.id);
	}
	const row = (thread: ThreadInfo): React.ReactElement => {
		const sessions = children.get(thread.id);
		const open = expanded.has(thread.id);

		const item = props.sidebar?.byId.get(thread.id);
		const project =
			props.flat &&
			props.sidebar?.projects.find(p => p.id === thread.projectId);
		const status = threadStateLabel(thread.runState);
		const draft =
			item?.unsent &&
			thread.runState !== 'running' &&
			thread.runState !== 'waiting-approval';
		const info = [
			project && project.displayName,
			item?.indicator === 'completed' && 'Completed',
			draft && 'Draft',
			item?.mark.unread && 'Unread',
		]
			.filter(Boolean)
			.join(' · ');
		const selected = thread.id === props.activeThreadId;
		const waiting = thread.runState === 'waiting-approval';
		const contextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
			if (!props.onActions || props.pending) return;
			if (waiting && thread.projectId !== props.activeProjectId) return;
			event.preventDefault();
			const opener = event.currentTarget;
			const offset = Math.max(
				0,
				event.clientX - opener.getBoundingClientRect().left,
			);
			props.onActions(thread.id, opener, offset);
		};
		const risk = props.retention?.byThread.get(thread.id);
		const riskLabel = risk ? retentionLabel(risk) : null;
		const age = (
			<time className="thread-age" dateTime={thread.lastActivityAt}>
				{compactAge(thread.lastActivityAt, props.now)}
			</time>
		);
		return (
			<li
				key={thread.id}
				className="thread-row"
				data-parent={!!sessions}
				data-thread-id={thread.id}
				data-selected={selected}
				data-unread={item?.mark.unread || undefined}
			>
				{sessions && (
					<button
						type="button"
						className="thread-branches-toggle"
						aria-label={`Side chats for ${thread.title} (${sessions.length})`}
						aria-expanded={open}
						onClick={() =>
							setExpanded(previous => {
								const next = new Set(previous);
								if (open) next.delete(thread.id);
								else next.add(thread.id);
								return next;
							})
						}
					>
						<ChevronRight size={14} />
					</button>
				)}
				<button
					type="button"
					className="thread-open"
					aria-label={`${thread.title} · ${status}${riskLabel ? `, ${riskLabel}` : ''}`}
					aria-description={info || undefined}
					aria-current={selected ? 'true' : undefined}
					title={
						riskLabel
							? `${riskLabel}. ${props.retention?.hint}`
							: `${thread.title} · ${item?.indicator === 'completed' ? 'completed' : status}`
					}
					disabled={props.pending}
					onContextMenu={contextMenu}
					onClick={() => props.onOpen(thread.id)}
				>
					{item?.indicator && (
						<span
							className="thread-indicator"
							aria-hidden
							data-indicator={item.indicator}
						/>
					)}
					{project && <ProjectIcon project={project} />}
					<span className="thread-copy">
						<span className="thread-title">{thread.title}</span>
						{project && (
							<span className="thread-source">{project.displayName}</span>
						)}
						{riskLabel && <span className="thread-retention">{riskLabel}</span>}
					</span>
					{draft && (
						<>
							<Pencil size={13} aria-hidden />
							<span className="overlay-sr-only">Draft</span>
						</>
					)}
					{thread.runState === 'interrupted' && (
						<CirclePause size={13} aria-label="Interrupted" />
					)}
					{age}
				</button>
				{props.onActions && !waiting && (
					<button
						type="button"
						className="thread-more"
						aria-label={
							selected ? 'thread actions' : `Thread actions for ${thread.title}`
						}
						aria-description={selected ? thread.title : undefined}
						title={`Thread actions for ${thread.title}`}
						aria-haspopup="dialog"
						disabled={props.pending}
						onContextMenu={contextMenu}
						onClick={event => props.onActions?.(thread.id, event.currentTarget)}
					>
						<Icon name="more" size={16} />
					</button>
				)}
				{sessions && open && (
					<ol className="thread-list thread-branches">{sessions.map(row)}</ol>
				)}
			</li>
		);
	};
	return (
		<section
			className="thread-rail thread-group"
			data-flat={props.flat}
			aria-label={props.label ?? 'project threads'}
		>
			<ol className="thread-list">
				{visible.filter(thread => !nested.has(thread.id)).map(row)}
			</ol>
		</section>
	);
}
