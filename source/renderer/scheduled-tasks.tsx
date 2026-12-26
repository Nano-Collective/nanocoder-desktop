import {
	CalendarClock,
	FileText,
	Folder,
	GitCommitHorizontal,
	NotebookPen,
	Pause,
	Play,
	Plus,
	Repeat2,
	ShieldCheck,
} from 'lucide-react';
import * as React from 'react';
import {Dropdown} from '@/renderer/dropdown';
import {Icon} from '@/renderer/icons';
import {
	type LocalTask,
	linkedThreadId,
	type PlanDraft,
	projectTasks,
	reviseTask,
} from '@/renderer/local-tasks';
import {Button} from '@/renderer/ui';
import type {useLocalTasks} from '@/renderer/use-local-tasks';
import type {PermissionRequestInfo, ProjectInfo} from '@/shared/ipc';

const {useEffect, useLayoutEffect, useReducer, useRef, useState} = React;
type TaskState = ReturnType<typeof useLocalTasks>;
export interface ScheduleScope {
	project: ProjectInfo;
	state: TaskState;
}

export interface ScheduledTasksProps extends ScheduleScope {
	threadId?: string;
	onThread(id: string): void;
}

const planLimit = 8000;
const examples = [
	{
		name: 'Change summary',
		icon: GitCommitHorizontal,
		text: 'Summarise the last 24 hours of commits. Group related changes and flag anything that needs follow-up. Do not modify files.',
	},
	{
		name: 'Risk review',
		icon: ShieldCheck,
		text: 'Review recent changes for possible regressions and missing tests. Cite files and lines. Do not modify files.',
	},
	{
		name: 'Release notes',
		icon: FileText,
		text: 'Draft release notes from the commits since the latest tag. Focus on user-visible changes. Do not modify files.',
	},
];

const repeats = [
	{value: '0', label: 'Once'},
	{value: '3600000', label: 'Hourly'},
	{value: '86400000', label: 'Every 24 hours'},
	{value: '604800000', label: 'Every 7 days'},
];

function PlanTiming({interval, time}: {interval: number; time?: string}) {
	return (
		<div className="plan-timing">
			<span>
				<Repeat2 size={14} aria-hidden="true" />
				{repeats.find(option => Number(option.value) === interval)?.label}
			</span>
			{time && (
				<span>
					<CalendarClock size={14} aria-hidden="true" />
					{time}
				</span>
			)}
		</div>
	);
}

function useFutureTime(due: number) {
	const [, refresh] = useReducer(n => n + 1, 0);
	const delay = due - Date.now();
	useEffect(() => {
		if (delay <= 0) return;
		const timer = window.setTimeout(refresh, Math.min(delay, 86_400_000));
		return () => window.clearTimeout(timer);
	}, [delay]);
	return delay > 0;
}

function localTime(value: number) {
	const date = new Date(value);
	return new Date(value - date.getTimezoneOffset() * 60000)
		.toISOString()
		.slice(0, 16);
}

function displayTime(value: number) {
	return new Date(value).toLocaleString(undefined, {
		dateStyle: 'medium',
		timeStyle: 'short',
	});
}

function available(project: ProjectInfo) {
	return project.trusted && project.availability === 'available';
}

function ReviewPlan({
	task,
	disabled,
	bringForward,
	back,
	onBack,
	onApprove,
}: {
	task: Pick<LocalTask, 'root' | 'name' | 'text' | 'interval' | 'due'>;
	disabled: boolean;
	bringForward?: boolean;
	back: string;
	onBack(): void;
	onApprove(): void;
}) {
	const heading = useRef<HTMLHeadingElement>(null);
	useLayoutEffect(() => heading.current?.focus(), []);
	const later = useFutureTime(task.due);
	return (
		<div className="plan-review">
			<h4 ref={heading} tabIndex={-1}>
				Approve this plan?
			</h4>
			<p className="plan-path">
				<Folder size={15} aria-hidden="true" />
				<bdi>{task.root}</bdi>
			</p>
			{task.name && <strong>{task.name}</strong>}
			<pre>{task.text}</pre>
			<PlanTiming
				interval={task.interval}
				time={later ? displayTime(task.due) : 'As soon as available'}
			/>
			{bringForward && (
				<p>
					Approval brings the next run forward. Until then, the existing
					schedule still applies.
				</p>
			)}
			<p>
				Each run starts a new chat in normal mode using the current project
				model. Runs may cost money and modify this folder. Existing tool
				permissions apply.
			</p>
			<p>
				If this project is busy, missed runs wait and run once when it is free.
			</p>
			{task.interval > 0 && (
				<p>Repeats count from the end of each run and stop on failure.</p>
			)}
			<div className="task-actions">
				<Button onClick={onBack}>{back}</Button>
				<Button
					className="task-primary"
					disabled={disabled}
					onClick={onApprove}
				>
					Approve and {later ? 'schedule' : 'run'}
				</Button>
			</div>
		</div>
	);
}

function planDraft(root: string, editing?: LocalTask): PlanDraft {
	const start =
		editing && editing.due > Date.now() ? localTime(editing.due) : '';
	return {
		root,
		editing,
		name: editing?.name ?? '',
		text: editing?.text ?? '',
		scheduled: Boolean(start),
		start,
		interval: editing?.interval ?? 0,
	};
}

function PlanEditor({
	state,
	project,
	draft,
	proposal,
}: ScheduleScope & {
	draft: PlanDraft;
	proposal?: {
		setDraft(draft: PlanDraft): void;
		decide(task?: LocalTask): void;
	};
}) {
	const {editing, name, text, start, scheduled, interval} = draft;
	const update = (fields: Partial<PlanDraft>) => {
		const next = {...draft, ...fields};
		if (proposal) proposal.setDraft(next);
		else state.setDraft(project.id, next);
	};
	const input = useRef<HTMLTextAreaElement>(null);
	const [review, setReview] = useState(false);
	const wasReviewing = useRef(false);
	useLayoutEffect(() => {
		if (wasReviewing.current) input.current?.focus();
		wasReviewing.current = review;
	}, [review]);
	const {tasks, setTasks, notes} = state;
	const note = notes[project.id];
	const memory = note?.root === project.canonicalRoot ? note.text : '';
	const due = scheduled ? new Date(start).getTime() : Date.now();
	const later = useFutureTime(scheduled && proposal ? due || 0 : 0);
	const invalidTime =
		scheduled && proposal && (!later || localTime(due) !== start);
	const full = !editing && tasks.length >= 30;
	const valid =
		available(project) &&
		!full &&
		!invalidTime &&
		text.trim() &&
		text.length <= planLimit &&
		Number.isFinite(due);
	const plan = {
		root: project.canonicalRoot,
		name: name.trim(),
		text: text.trim(),
		due,
		interval,
	};
	const approve = () => {
		if (!valid || (proposal && scheduled && due <= Date.now())) return;
		const task: LocalTask = {
			...plan,
			id: editing?.id ?? crypto.randomUUID(),
			threadId: editing?.threadId,
			projectId: project.id,
			status: 'approved',
		};
		if (proposal) return proposal.decide(task);
		setTasks(list =>
			editing ? reviseTask(list, editing, task) : [task, ...list],
		);
		state.setDraft(project.id);
	};
	if (review) {
		return (
			<ReviewPlan
				task={plan}
				disabled={!valid}
				back="Back to editing"
				onBack={() => setReview(false)}
				onApprove={approve}
			/>
		);
	}
	return (
		<section className="plan-editor">
			{!proposal && <h4>{editing ? 'Edit plan' : 'New plan'}</h4>}
			<label className="plan-field">
				Plan name
				<input
					placeholder="Optional"
					maxLength={80}
					value={name}
					onChange={e => update({name: e.target.value})}
				/>
			</label>
			<label className="plan-field">
				Instructions
				<textarea
					ref={input}
					data-autofocus
					aria-label="Task plan"
					placeholder="What should Nanocoder do in this folder?"
					rows={4}
					maxLength={planLimit}
					value={text}
					onChange={e => update({text: e.target.value})}
				/>
			</label>
			{!editing && !text && (
				<div className="task-actions plan-examples">
					{examples.map(({name: title, icon: ExampleIcon, text: prompt}) => (
						<Button
							key={title}
							onClick={() => {
								update({name: name || title, text: prompt});
								input.current?.focus();
							}}
						>
							<ExampleIcon size={14} aria-hidden="true" />
							{title}
						</Button>
					))}
				</div>
			)}
			{memory.trim() && (
				<Button
					disabled={text.length + memory.length + (text ? 2 : 0) > planLimit}
					onClick={() =>
						update({text: [text, memory].filter(Boolean).join('\n\n')})
					}
				>
					<NotebookPen size={14} aria-hidden="true" /> Add notes to plan
				</Button>
			)}
			<div className="task-schedule">
				<div className="plan-field">
					First run
					<Dropdown
						prefix={<CalendarClock size={15} aria-hidden="true" />}
						aria-label="Start plan"
						value={scheduled ? 'scheduled' : 'now'}
						options={[
							{value: 'now', label: 'After approval'},
							{value: 'scheduled', label: 'Pick a time'},
						]}
						onChange={value => update({scheduled: value === 'scheduled'})}
					/>
				</div>
				<div className="plan-field">
					Repeat
					<Dropdown
						prefix={<Repeat2 size={15} aria-hidden="true" />}
						aria-label="Repeat task"
						value={String(interval)}
						options={repeats}
						onChange={value => update({interval: Number(value)})}
					/>
				</div>
			</div>
			{scheduled && (
				<label className="task-date">
					Start time ({Intl.DateTimeFormat().resolvedOptions().timeZone})
					<input
						type="datetime-local"
						value={start}
						onChange={e => update({start: e.target.value})}
					/>
				</label>
			)}
			{invalidTime && start && (
				<p role="alert">Choose a valid future time or start after approval.</p>
			)}
			<p className="plan-destination">
				<Icon name="thread" size={15} />
				New chat in normal mode · Waits until the project is free
			</p>
			{full ? (
				<p>Remove a plan to schedule another.</p>
			) : editing ? (
				<p>The original plan stays paused until you approve it again.</p>
			) : interval ? (
				<p>Repeats start after each run finishes and stop on failure.</p>
			) : null}
			<div className="task-actions">
				{(proposal || state.drafts[project.id] === draft) && (
					<Button
						onClick={() =>
							proposal ? proposal.decide() : state.setDraft(project.id)
						}
					>
						{proposal ? 'Decline' : editing ? 'Cancel edit' : 'Cancel'}
					</Button>
				)}
				<Button
					className="task-primary"
					disabled={!valid}
					onClick={() => setReview(true)}
				>
					Review plan
				</Button>
			</div>
		</section>
	);
}

export function ScheduleQuestion({
	scope,
	proposal,
	decide,
}: {
	scope?: ScheduleScope;
	proposal: NonNullable<PermissionRequestInfo['schedule']>;
	decide(task?: LocalTask): void;
}) {
	const [draft, setDraft] = useState<PlanDraft>(() => ({
		root: proposal.root,
		name: proposal.name ?? '',
		text: proposal.instructions,
		start: proposal.start ?? '',
		scheduled: !!proposal.start,
		interval: {once: 0, hourly: 3600000, daily: 86400000, weekly: 604800000}[
			proposal.repeat ?? 'once'
		],
	}));
	if (
		!scope ||
		scope.project.id !== proposal.projectId ||
		scope.project.canonicalRoot !== proposal.root ||
		!available(scope.project)
	) {
		return (
			<>
				<p role="alert">The original trusted folder is unavailable.</p>
				<Button onClick={() => decide()}>Decline</Button>
			</>
		);
	}
	return (
		<div className="scheduled-tasks">
			<div className="plan-heading">
				<Folder size={16} aria-hidden="true" />
				<strong title={proposal.root}>{scope.project.displayName}</strong>
				<p>Reloading or quitting clears this plan.</p>
			</div>
			<PlanEditor {...scope} draft={draft} proposal={{setDraft, decide}} />
		</div>
	);
}

function PlanRow({
	project,
	state,
	task,
	onThread,
	onEdit,
}: ScheduleScope & {
	task: LocalTask;
	onThread?(id: string): void;
	onEdit?(task: LocalTask): void;
}) {
	const [review, setReview] = useState<LocalTask | null>(null);
	const update = (next: LocalTask | null) =>
		state.setTasks(list => reviseTask(list, task, next));
	const pause = () => {
		const paused: LocalTask = {...task, status: 'paused', detail: undefined};
		update(paused);
		return paused;
	};
	const {threadId, status} = task;
	const linked = linkedThreadId(task);
	const resume = status === 'paused';
	const later = useFutureTime(status === 'approved' ? task.due : 0);
	const waiting = status === 'approved' && !later;
	const summary =
		task.text.length > 140 ? `${task.text.slice(0, 140)}…` : task.text;
	if (review === task) {
		const due = resume ? task.due : Date.now();
		return (
			<ReviewPlan
				task={{...task, due}}
				disabled={!available(project)}
				bringForward={status === 'approved'}
				back="Cancel"
				onBack={() => setReview(null)}
				onApprove={() => {
					if (!available(project)) return;
					update({...task, due, status: 'approved', detail: undefined});
					setReview(null);
				}}
			/>
		);
	}
	return (
		<section className="plan-row" data-status={waiting ? 'waiting' : status}>
			<div className="plan-summary">
				<strong>{task.name || summary}</strong>
				<span className="plan-status">
					{waiting
						? 'Waiting for project'
						: {
								approved: 'Scheduled',
								running: 'Running',
								completed: 'Completed',
								paused: 'Paused',
								failed: 'Failed',
							}[status]}
				</span>
			</div>
			{task.name && <p>{summary}</p>}
			<PlanTiming
				interval={task.interval}
				time={later ? `Next run ${displayTime(task.due)}` : undefined}
			/>
			{task.detail && status !== 'completed' && <p>{task.detail}</p>}
			<div className="task-actions">
				{(later || status === 'completed') && (
					<Button
						disabled={!available(project)}
						onClick={() => setReview(task)}
					>
						<Play size={13} aria-hidden="true" /> Run now
					</Button>
				)}
				{(status === 'approved' || resume) && (
					<Button
						disabled={resume && !available(project)}
						onClick={resume ? () => setReview(task) : pause}
					>
						{resume ? (
							<Play size={13} aria-hidden="true" />
						) : (
							<Pause size={13} aria-hidden="true" />
						)}
						{resume ? 'Resume' : 'Pause'}
					</Button>
				)}
				{status === 'running' && threadId && (
					<Button
						onClick={() =>
							void window.desktop.cancelThread({
								projectId: project.id,
								threadId,
							})
						}
					>
						Stop run
					</Button>
				)}
				{linked && onThread && (
					<Button onClick={() => onThread(linked)}>
						<Icon name="thread" size={14} /> View chat
					</Button>
				)}
				{onEdit && status !== 'running' && (
					<div className="plan-tools">
						<Button
							aria-label={
								status === 'approved' ? 'Pause and edit' : 'Edit plan'
							}
							title={status === 'approved' ? 'Pause and edit' : 'Edit plan'}
							onClick={() => onEdit(pause())}
						>
							<Icon name="rename" size={14} />
						</Button>
						<Button
							aria-label="Remove plan"
							title="Remove plan"
							onClick={() => update(null)}
						>
							<Icon name="delete" size={14} />
						</Button>
					</div>
				)}
			</div>
		</section>
	);
}

export function ScheduledTasks({
	project,
	state,
	threadId,
	onThread,
}: ScheduledTasksProps) {
	const plans = projectTasks(state.tasks, project);
	const saved = state.drafts[project.id];
	const draft =
		saved?.root === project.canonicalRoot &&
		(!saved.editing || plans.includes(saved.editing))
			? saved
			: undefined;
	const edit = (task?: LocalTask) =>
		state.setDraft(project.id, planDraft(project.canonicalRoot, task));
	const showEditor = Boolean(draft || !plans.length);
	return (
		<div className="scheduled-tasks">
			<div className="plan-heading">
				<Folder size={16} aria-hidden="true" />
				<strong title={project.canonicalRoot}>{project.displayName}</strong>
				{!showEditor && (
					<Button className="task-primary" onClick={() => edit()}>
						<Plus size={14} aria-hidden="true" /> New plan
					</Button>
				)}
				<p>Reloading or quitting clears these local plans.</p>
			</div>
			{!available(project) && (
				<p role="alert">Open a trusted folder to run tasks.</p>
			)}
			{showEditor ? (
				<PlanEditor
					state={state}
					project={project}
					draft={draft ?? planDraft(project.canonicalRoot)}
				/>
			) : (
				plans
					.sort((a, b) =>
						threadId
							? Number(linkedThreadId(b) === threadId) -
								Number(linkedThreadId(a) === threadId)
							: 0,
					)
					.map(task => (
						<PlanRow
							key={task.id}
							project={project}
							state={state}
							task={task}
							onThread={onThread}
							onEdit={edit}
						/>
					))
			)}
		</div>
	);
}

export function ThreadAutomations({
	project,
	threadId,
	state,
	onManage,
}: ScheduleScope & {threadId: string; onManage(): void}) {
	const linked = projectTasks(state.tasks, project, threadId);
	if (!linked.length) return null;
	return (
		<section className="thread-automations" aria-label="Automations">
			<div className="plan-heading">
				<CalendarClock size={16} aria-hidden="true" />
				<strong>Automations</strong>
				<Button onClick={onManage}>Manage</Button>
			</div>
			{linked.map(task => (
				<PlanRow key={task.id} task={task} project={project} state={state} />
			))}
		</section>
	);
}
