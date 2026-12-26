import {Folder, History, NotebookPen, ShieldQuestion, X} from 'lucide-react';
import {type ReactNode, type RefObject, useState} from 'react';
import type {HistoryItem} from '@/renderer/activity-history';
import {TaskSection} from '@/renderer/task-section';
import {Button} from '@/renderer/ui';
import type {useLocalTasks} from '@/renderer/use-local-tasks';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

const clock = new Intl.DateTimeFormat(undefined, {
	hour: 'numeric',
	minute: '2-digit',
});

export function ActivityInbox({
	state,
	children,
	contextPanel,
	project,
	sidebar,
	onThread,
	ref: dialog,
}: {
	children?: ReactNode;
	contextPanel(close: () => void): ReactNode;
	state: ReturnType<typeof useLocalTasks>;
	project: ProjectInfo;
	sidebar: SidebarThreads;
	onThread(id: string): void;
	ref: RefObject<HTMLDialogElement | null>;
}) {
	const [open, setOpen] = useState(false);
	const {notes, setNotes, inbox, unread, setUnread} = state;
	const note = notes[project.id];
	const memory = note?.root === project.canonicalRoot ? note.text : '';
	const pending = open
		? sidebar.rows.filter(row => row.thread.runState === 'waiting-approval')
		: [];
	const history = new Map<ThreadInfo, HistoryItem[]>();
	if (open)
		for (const entry of inbox) {
			const thread = sidebar.byId.get(entry.threadId)?.thread;
			if (thread?.projectId !== entry.projectId) continue;
			const entries = history.get(thread);
			if (entries) entries.push(entry);
			else history.set(thread, [entry]);
		}
	const row = (thread: ThreadInfo, entries?: HistoryItem[]) => (
		<Button
			key={thread.id}
			className="task-entry"
			type="button"
			onClick={() => {
				dialog.current?.close();
				onThread(thread.id);
			}}
		>
			<span className="task-name" title={thread.title}>
				{thread.title}
				<small>{sidebar.names.get(thread.projectId)}</small>
			</span>
			{entries ? (
				<span className="task-outcomes">
					{entries.map(({status, time}, index) => (
						<span key={`${time}:${status}:${index}`}>
							<span className="task-state" data-state={status}>
								{status}
							</span>
							<time dateTime={new Date(time).toISOString()}>
								{clock.format(time)}
							</time>
						</span>
					))}
				</span>
			) : (
				<span className="task-state" data-state="Review">
					Review
				</span>
			)}
		</Button>
	);
	return (
		<>
			<Button
				type="button"
				aria-label="Activity inbox"
				title="Activity history"
				className="workspace-tool-button activity-trigger"
				aria-haspopup="dialog"
				aria-description={unread ? 'Unread activity' : undefined}
				data-unread={unread}
				onClick={() => dialog.current?.showModal()}
			>
				<History size={16} aria-hidden="true" />
			</Button>
			<dialog
				className="tasks-dialog"
				ref={dialog}
				aria-label="Activity inbox"
				onToggle={event => {
					setOpen(event.currentTarget.open);
					setUnread(false);
				}}
			>
				<header>
					<h2>
						<History size={19} aria-hidden="true" />
						Activity history
					</h2>
					<Button
						className="close-button"
						aria-label="Close activity"
						onClick={() => dialog.current?.close()}
					>
						<X size={16} />
					</Button>
				</header>
				<div className="task-project">
					<Folder size={14} aria-hidden="true" />
					<strong title={project.canonicalRoot}>{project.displayName}</strong>
					<span>
						{project.scope === 'project'
							? 'Notes and activity clear'
							: 'Activity clears'}{' '}
						on reload or quit.
					</span>
				</div>
				{!!pending.length && (
					<section aria-label="Needs you">
						<h3>
							<ShieldQuestion size={16} aria-hidden="true" />
							Needs you
						</h3>
						{pending.map(({thread}) => row(thread))}
					</section>
				)}
				{project.scope === 'project' && (
					<div className="task-sections">
						{project.trusted &&
							project.availability === 'available' &&
							contextPanel(() => dialog.current?.close())}
						<TaskSection title="Project notes" icon={NotebookPen}>
							<textarea
								aria-label="Project notes"
								rows={2}
								placeholder="Conventions and reminders for this folder"
								maxLength={3000}
								value={memory}
								onChange={e => {
									const value = e.target.value;
									setNotes(prev => ({
										...prev,
										[project.id]: {root: project.canonicalRoot, text: value},
									}));
								}}
							/>
						</TaskSection>
						{children}
					</div>
				)}
				<section aria-label="Activity history">
					<h3>Recent activity across projects</h3>
					{!history.size && <p>Run outcomes and decisions will appear here.</p>}
					{Array.from(history, ([thread, entries]) => row(thread, entries))}
				</section>
			</dialog>
		</>
	);
}
