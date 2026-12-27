import {
	Bot,
	ChevronDown,
	ChevronRight,
	FileCode2,
	FileDiff,
	FolderClosed,
	GitBranch,
	MessageSquareText,
	NotebookPen,
} from 'lucide-react';
import * as React from 'react';
import {HistorySearch, ThreadHistory} from '@/renderer/history-tools';
import {Icon} from '@/renderer/icons';
import {shortRoot} from '@/renderer/recency';
import {visibleEntries} from '@/renderer/review-controller';
import {ThreadAutomations} from '@/renderer/scheduled-tasks';
import {TaskSection} from '@/renderer/task-section';
import type {Transcript} from '@/renderer/transcript';
import {transcriptRowKeys} from '@/renderer/transcript-find';
import {Button, Loading} from '@/renderer/ui';
import type {useLocalTasks} from '@/renderer/use-local-tasks';
import {type TranscriptStore, useTranscriptView} from '@/renderer/use-threads';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';
import type {LineCounts, ReviewEntry, ReviewStatus} from '@/shared/review';
import {subagentLabel} from '@/shared/subagents';

export function previousAgentRuns(transcript: Transcript) {
	const keys = transcriptRowKeys(transcript.items);
	const runs: {key: string; label: string}[] = [];
	for (let index = transcript.items.length - 1; index >= 0; index--) {
		const item = transcript.items[index];
		if (item.kind === 'tool' && item.delegation) {
			if (
				item.delegation.history ||
				item.turnOutcome ||
				['completed', 'failed', 'cancelled'].includes(item.status)
			) {
				runs.push({
					key: keys[index],
					label:
						subagentLabel(item.delegation.task) ??
						subagentLabel(item.delegation.role, 160) ??
						subagentLabel(item.title) ??
						'Subagent',
				});
			}
		} else if (item.kind === 'subagent' && item.state === 'idle') {
			runs.push({
				key: keys[index],
				label:
					subagentLabel(item.description) ??
					subagentLabel(item.title) ??
					'Subagent',
			});
		}
	}
	return runs;
}

export function changedFiles(entries: ReviewEntry[], notShown: number) {
	const total = {added: 0, removed: 0};
	let complete = entries.length > 0 && !notShown;
	const files = entries.map(entry => {
		const counts =
			entry.untracked || entry.conflicted
				? undefined
				: entry.staged !== 'none' && entry.unstaged !== 'none'
					? entry.netCounts
					: entry.staged !== 'none'
						? entry.stagedCounts
						: entry.unstagedCounts;
		if (!counts) complete = false;
		else {
			total.added += counts.added;
			total.removed += counts.removed;
		}
		return {path: entry.path, counts};
	});
	return {files, total: complete ? total : null};
}

function Delta({counts}: {counts: LineCounts}) {
	return (
		<span className="thread-delta">
			<span>
				+{counts.added}
				<span className="overlay-sr-only"> lines added</span>
			</span>
			<span>
				−{counts.removed}
				<span className="overlay-sr-only"> lines removed</span>
			</span>
		</span>
	);
}

function FileChanges({
	review,
	reviewOpen,
	onToggleReview,
	onExpand,
}: {
	review: ReviewStatus & {available: true};
	reviewOpen: boolean;
	onToggleReview(): void;
	onExpand(): void;
}) {
	const countId = React.useId();
	const filesId = React.useId();
	const [expanded, setExpanded] = React.useState(false);
	const {files, total} = React.useMemo(
		() => changedFiles(visibleEntries(review, 'all'), review.notShown),
		[review],
	);
	const count = files.length + review.notShown;
	const shown = files.slice(0, 8);
	return (
		<div className="thread-details-changes">
			<div>
				<button
					type="button"
					aria-describedby={countId}
					onClick={onToggleReview}
				>
					<FileDiff size={16} aria-hidden="true" />
					{reviewOpen ? 'Hide changes' : 'Show changes'}
				</button>
				{count > 0 ? (
					<button
						type="button"
						aria-label="Changed files"
						title={
							expanded
								? 'Hide changed files'
								: 'Show changed files and line counts'
						}
						aria-expanded={expanded}
						aria-controls={filesId}
						onClick={() => {
							if (!expanded) onExpand();
							setExpanded(!expanded);
						}}
					>
						<span className="thread-details-count" id={countId}>
							{count} {count === 1 ? 'file' : 'files'}
						</span>
						{total && <Delta counts={total} />}
						<ChevronRight size={14} aria-hidden="true" />
					</button>
				) : (
					<span className="thread-details-count" id={countId}>
						No changes
					</span>
				)}
			</div>
			<ul id={filesId} hidden={!expanded}>
				{shown.map(({path, counts}) => (
					<li key={path}>
						<FileCode2 size={14} aria-hidden="true" />
						<bdi>{path}</bdi>
						{counts && <Delta counts={counts} />}
					</li>
				))}
				{count > shown.length && (
					<li>{count - shown.length} more in Changes</li>
				)}
			</ul>
		</div>
	);
}

function ThreadHeader({
	project,
	thread,
	reviewOpen,
	onToggleReview,
	onClose,
}: {
	project: ProjectInfo;
	thread: ThreadInfo;
	reviewOpen: boolean;
	onToggleReview(): void;
	onClose?: () => void;
}) {
	const standalone = project.scope === 'standalone';
	const canRead =
		!standalone && project.trusted && project.availability === 'available';
	const [review, setReview] = React.useState<ReviewStatus | null>(null);
	const [includeLineCounts, setIncludeLineCounts] = React.useState(false);
	React.useEffect(() => {
		if (!canRead) return;
		let current = true;
		void window.desktop.review
			.status({
				projectId: project.id,
				refresh: !includeLineCounts,
				includeLineCounts,
			})
			.then(
				result => {
					if (current)
						setReview(
							result.ok
								? result.value
								: {available: false, reason: result.error.message},
						);
				},
				() => {
					if (current) setReview({available: false, reason: 'Git unavailable'});
				},
			);
		return () => {
			current = false;
		};
	}, [project.id, canRead, includeLineCounts]);
	const branch = review?.available
		? (review.branch ??
			(review.head
				? `Detached HEAD · ${review.head.slice(0, 8)}`
				: 'Unavailable'))
		: null;
	return (
		<>
			<header>
				<span className="thread-details-mark">
					<MessageSquareText size={19} aria-hidden="true" />
				</span>
				<div>
					<h3 title={thread.title}>
						<span className="overlay-sr-only">Current thread: </span>
						{thread.title}
					</h3>
					<div className="thread-details-location">
						{standalone ? (
							<span>Standalone · No project folder attached</span>
						) : (
							<span title={project.canonicalRoot}>
								<FolderClosed size={13} aria-hidden="true" />
								<bdi>{project.displayName}</bdi>
								<span className="overlay-sr-only">
									{' '}
									{shortRoot(project.canonicalRoot)}
								</span>
							</span>
						)}
						{canRead && branch && (
							<span title={branch}>
								<GitBranch size={13} aria-hidden="true" />
								<span className="overlay-sr-only">Git branch: </span>
								<bdi>{branch}</bdi>
							</span>
						)}
					</div>
				</div>
				<button
					type="button"
					className="dialog-close"
					aria-label="Close thread details"
					onClick={onClose}
				>
					<Icon name="close" size={15} />
				</button>
			</header>
			{!standalone &&
				(!canRead ? (
					<p className="thread-details-muted">
						{project.trusted ? 'Project unavailable' : 'Project not trusted'}
					</p>
				) : !review ? (
					<Loading className="thread-details-muted">
						reading Git status…
					</Loading>
				) : review.available ? (
					<FileChanges
						review={review}
						reviewOpen={reviewOpen}
						onToggleReview={onToggleReview}
						onExpand={() => setIncludeLineCounts(true)}
					/>
				) : (
					<p role="status" className="thread-details-muted">
						{review.reason}
					</p>
				))}
		</>
	);
}

const noAgentRuns = (): {key: string; label: string}[] => [];

export function ThreadDetailsBody({
	project,
	thread,
	automations,
	contextPanel,
	projectTools,
	onClose,
	transcripts,
	agents,
	openRevision,
	onBranch,
	onHistoryOpen,
	reviewOpen,
	onToggleReview,
}: {
	project: ProjectInfo;
	thread: ThreadInfo;
	automations?: React.ReactNode;
	contextPanel?: () => React.ReactNode;
	projectTools?: React.ReactNode;
	onClose?: () => void;
	transcripts: TranscriptStore;
	agents: readonly {key: string; label: string}[];
	openRevision: number;
	onBranch?: (text: string) => void;
	onHistoryOpen?: (id: string) => void;
	reviewOpen: boolean;
	onToggleReview(): void;
}) {
	const standalone = project.scope === 'standalone';
	const available = project.trusted && project.availability === 'available';
	const history =
		openRevision > 0 && available && !!onBranch && !!onHistoryOpen;
	const search = history && (
		<div className="history-tools">
			<HistorySearch
				projectId={thread.projectId}
				standalone={standalone}
				onOpen={onHistoryOpen}
			/>
		</div>
	);
	return (
		<>
			{openRevision > 0 && (
				<ThreadHeader
					key={`${project.canonicalRoot}:${available}:${openRevision}`}
					project={project}
					thread={thread}
					onClose={onClose}
					reviewOpen={reviewOpen}
					onToggleReview={onToggleReview}
				/>
			)}
			{automations}
			<section className="task-sections">
				<h4>This thread</h4>
				{!standalone && available && contextPanel?.()}
				<TaskSection title="Previous agents" icon={Bot} value={agents.length}>
					{agents.length > 0 ? (
						<ul>
							{agents.map(run => (
								<li key={run.key}>{run.label}</li>
							))}
						</ul>
					) : (
						<p>None reported in this thread</p>
					)}
				</TaskSection>
				{history && (
					<ThreadHistory
						thread={thread}
						transcripts={transcripts}
						standalone={standalone}
						onBranch={onBranch}
					/>
				)}
				{standalone && search}
			</section>
			{!standalone && (
				<section className="task-sections">
					<h4>Project</h4>
					{projectTools}
					{search}
				</section>
			)}
		</>
	);
}

export function ThreadDetails({
	project,
	thread,
	tasks,
	comparison,
	contextPanel,
	onManageTasks,
	transcripts,
	onBranch,
	onHistoryOpen,
	reviewOpen,
	onToggleReview,
}: {
	project: ProjectInfo;
	thread: ThreadInfo;
	tasks: ReturnType<typeof useLocalTasks>;
	comparison: React.ReactNode;
	contextPanel(close: () => void): React.ReactNode;
	onManageTasks(): void;
	transcripts: TranscriptStore;
	onBranch?: (text: string) => void;
	onHistoryOpen?: (id: string) => void;
	reviewOpen: boolean;
	onToggleReview(): void;
}) {
	const dialog = React.useRef<HTMLDialogElement>(null);
	const id = React.useId();
	const [openRevision, setOpenRevision] = React.useState(0);
	const open = openRevision > 0;
	// Closed, it follows nothing, so a streamed reply does not re-render it.
	const agents = useTranscriptView(
		transcripts,
		open ? previousAgentRuns : noAgentRuns,
	);
	React.useLayoutEffect(() => {
		if (openRevision > 0) dialog.current?.showModal();
	}, [openRevision]);
	if (project.id !== thread.projectId) return null;
	const note = tasks.notes[project.id];
	return (
		<>
			<Button
				className="workspace-tool-button thread-details-trigger"
				title="Thread details"
				aria-label="Thread details"
				aria-haspopup="dialog"
				aria-controls={id}
				aria-expanded={open}
				onClick={() => setOpenRevision(revision => revision + 1)}
			>
				<svg
					width="17"
					height="17"
					viewBox="0 0 20 20"
					aria-hidden="true"
					fill="none"
					stroke="currentColor"
					strokeLinecap="round"
					strokeWidth="1.55"
				>
					<rect x="1.85" y="2.45" width="16.3" height="15.1" rx="3.6" />
					<path d="M9 7.6h5.3M9 12.4h3.5" />
					<path strokeWidth="2.05" d="M5.9 7.6h.01M5.9 12.4h.01" />
				</svg>
				Details
				<ChevronDown size={12} aria-hidden="true" />
			</Button>
			<dialog
				id={id}
				ref={dialog}
				className="thread-details-dialog"
				aria-label="Thread details"
				closedby="any"
				onClose={event => {
					// The native close event is queued and can arrive after a reopen.
					if (!event.currentTarget.open) setOpenRevision(0);
				}}
			>
				<div data-stream-announcement-host="modal" />
				<ThreadDetailsBody
					project={project}
					thread={thread}
					automations={
						open && (
							<ThreadAutomations
								project={project}
								threadId={thread.id}
								state={tasks}
								onManage={() => {
									dialog.current?.close();
									onManageTasks();
								}}
							/>
						)
					}
					transcripts={transcripts}
					agents={agents}
					openRevision={openRevision}
					onClose={() => dialog.current?.close()}
					contextPanel={() => contextPanel(() => dialog.current?.close())}
					projectTools={
						<React.Fragment key={project.canonicalRoot}>
							<TaskSection title="Project notes" icon={NotebookPen}>
								<p>Notes clear on reload or quit.</p>
								<textarea
									aria-label="Project notes"
									rows={2}
									placeholder="Conventions and reminders for this folder"
									maxLength={3000}
									value={note?.root === project.canonicalRoot ? note.text : ''}
									onChange={event => {
										const text = event.target.value;
										tasks.setNotes(prev => ({
											...prev,
											[project.id]: {root: project.canonicalRoot, text},
										}));
									}}
								/>
							</TaskSection>
							{comparison}
						</React.Fragment>
					}
					onBranch={
						onBranch
							? text => {
									dialog.current?.close();
									onBranch(text);
								}
							: undefined
					}
					onHistoryOpen={
						onHistoryOpen
							? id => {
									dialog.current?.close();
									onHistoryOpen(id);
								}
							: undefined
					}
					reviewOpen={reviewOpen}
					onToggleReview={() => {
						dialog.current?.close();
						onToggleReview();
					}}
				/>
			</dialog>
		</>
	);
}
