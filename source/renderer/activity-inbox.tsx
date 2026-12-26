import {Folder, Inbox, NotebookPen, X} from 'lucide-react';
import {type ReactNode, useRef} from 'react';
import {TaskSection} from '@/renderer/task-section';
import {Button} from '@/renderer/ui';
import type {useLocalTasks} from '@/renderer/use-local-tasks';
import type {ProjectInfo} from '@/shared/ipc';

export function ActivityInbox({
	state,
	children,
	contextPanel,
	project,
	projects,
	onProject,
}: {
	children?: ReactNode;
	contextPanel(close: () => void): ReactNode;
	state: ReturnType<typeof useLocalTasks>;
	project: ProjectInfo;
	projects: ProjectInfo[];
	onProject(id: string): void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const {notes, setNotes, inbox, unread, setUnread} = state;
	const note = notes[project.id];
	const memory = note?.root === project.canonicalRoot ? note.text : '';
	return (
		<>
			<Button
				type="button"
				aria-label="Activity inbox"
				title="Activity inbox"
				className="workspace-tool-button activity-trigger"
				aria-haspopup="dialog"
				aria-description={unread ? 'Unread activity' : undefined}
				data-unread={unread}
				onClick={() => {
					dialog.current?.showModal();
					setUnread(false);
				}}
			>
				<Inbox size={16} aria-hidden="true" />
			</Button>
			<dialog className="tasks-dialog" ref={dialog} aria-label="Activity inbox">
				<header>
					<h2>
						<Inbox size={19} aria-hidden="true" />
						Activity inbox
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
					<span>Notes and activity clear on reload or quit.</span>
				</div>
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
				<section>
					<h3>Recent activity across projects</h3>
					{!inbox.length && (
						<p>Run updates and approval requests will appear here.</p>
					)}
					{inbox.map((entry, index) => {
						const target = projects.find(p => p.id === entry.projectId);
						if (!target) return null;
						return (
							<Button
								key={entry.time + '-' + index}
								className="task-entry"
								data-state={entry.status}
								type="button"
								onClick={() => {
									dialog.current?.close();
									onProject(target.id);
								}}
							>
								<span className="task-name">{target.displayName}</span>
								<span className="task-state">
									{
										{
											running: 'Running',
											finished: 'Finished',
											failed: 'Failed',
											'needs-approval': 'Approval needed',
											idle: 'Idle',
										}[entry.status]
									}
								</span>
								<time>
									{new Date(entry.time).toLocaleTimeString(undefined, {
										hour: 'numeric',
										minute: '2-digit',
									})}
								</time>
							</Button>
						);
					})}
				</section>
			</dialog>
		</>
	);
}
