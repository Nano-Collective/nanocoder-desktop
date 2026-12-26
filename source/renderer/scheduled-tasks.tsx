import {
	CalendarClock,
	Folder,
	NotebookPen,
	Pause,
	Play,
	Plus,
	Repeat2,
} from 'lucide-react';
import {useLayoutEffect, useRef, useState} from 'react';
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
import type {ProjectInfo} from '@/shared/ipc';

type TaskState = ReturnType<typeof useLocalTasks>;
interface Scope {
	project: ProjectInfo;
	state: TaskState;
}

export interface ScheduledTasksProps extends Scope {
	threadId?: string;
	onThread(id: string): void;
}

const repeats = [
	{value: '0', label: 'Once'},
	{value: '3600000', label: 'Hourly'},
	{value: '86400000', label: 'Every 24 hours'},
];

function frequency(interval: number) {
	return repeats.find(option => Number(option.value) === interval)?.label;
}

function localTime(value: number) {
	const date = new Date(value);
	return new Date(value - date.getTimezoneOffset() * 60000)
		.toISOString()
		.slice(0, 16);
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
	task: Pick<LocalTask, 'root' | 'text' | 'interval' | 'due'>;
	disabled: boolean;
	bringForward?: boolean;
	back: string;
	onBack(): void;
	onApprove(): void;
}) {
	const heading = useRef<HTMLHeadingElement>(null);
	useLayoutEffect(() => heading.current?.focus(), []);
	const later = task.due > Date.now();
	return (
		<div className="plan-review">
			<h4 ref={heading} tabIndex={-1}>
				Approve this plan?
			</h4>
			<p>{task.root}</p>
			<pre>{task.text}</pre>
			<strong>
				{later ? new Date(task.due).toLocaleString() : 'As soon as available'}
				{' · '}
				{frequency(task.interval)}
			</strong>
			{bringForward && (
				<p>
					Approval brings the next run forward. Until then, the existing
					schedule still applies.
				</p>
			)}
			<p>
				Each run starts a new chat in normal mode using the current project
				model. Runs may cost money and modify this folder. Existing tool
				permissions apply. Missed runs execute once when available.
			</p>
			{task.interval > 0 && (
				<p>
					Repeats count from the end of each run and stop on failure. Reloading
					or quitting clears the schedule.
				</p>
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
}: Scope & {
	draft: PlanDraft;
}) {
	const {editing, text, start, scheduled, interval} = draft;
	const update = (fields: Partial<PlanDraft>) =>
		state.setDraft(project.id, {...draft, ...fields});
	const discard = () => state.setDraft(project.id);
	const [review, setReview] = useState(false);
	const {tasks, setTasks, notes} = state;
	const note = notes[project.id];
	const memory = note?.root === project.canonicalRoot ? note.text : '';
	const due = scheduled ? new Date(start).getTime() : Date.now();
	const full = !editing && tasks.length >= 30;
	const valid =
		available(project) && !full && text.trim() && Number.isFinite(due);
	const plan = {root: project.canonicalRoot, text: text.trim(), due, interval};
	const approve = () => {
		if (!valid) return;
		const task: LocalTask = {
			...plan,
			id: editing?.id ?? crypto.randomUUID(),
			threadId: editing?.threadId,
			projectId: project.id,
			status: 'approved',
		};
		setTasks(list =>
			editing ? reviseTask(list, editing, task) : [task, ...list],
		);
		discard();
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
			<h4>{editing ? 'Edit plan' : 'New plan'}</h4>
			<textarea
				aria-label="Task plan"
				placeholder="Describe the steps for Nanocoder…"
				rows={4}
				maxLength={8000}
				value={text}
				onChange={e => update({text: e.target.value})}
			/>
			{memory.trim() && (
				<Button
					disabled={text.length + memory.length + (text ? 2 : 0) > 8000}
					onClick={() =>
						update({text: [text, memory].filter(Boolean).join('\n\n')})
					}
				>
					<NotebookPen size={14} aria-hidden="true" /> Add notes to plan
				</Button>
			)}
			<div className="task-schedule">
				<div className="task-choice">
					<CalendarClock size={15} aria-hidden="true" />
					<Dropdown
						aria-label="Start plan"
						value={scheduled ? 'scheduled' : 'now'}
						options={[
							{value: 'now', label: 'After approval'},
							{value: 'scheduled', label: 'Schedule…'},
						]}
						onChange={value => update({scheduled: value === 'scheduled'})}
					/>
				</div>
				<div className="task-choice">
					<Repeat2 size={15} aria-hidden="true" />
					<Dropdown
						aria-label="Repeat task"
						value={String(interval)}
						options={repeats}
						onChange={value => update({interval: Number(value)})}
					/>
				</div>
			</div>
			{scheduled && (
				<label className="task-date">
					Start time
					<input
						type="datetime-local"
						value={start}
						onChange={e => update({start: e.target.value})}
					/>
				</label>
			)}
			{full ? (
				<p>Remove a plan to schedule another.</p>
			) : editing ? (
				<p>The original plan stays paused until you approve it again.</p>
			) : interval ? (
				<p>Recurring plans stop if a run fails.</p>
			) : null}
			<div className="task-actions">
				{state.drafts[project.id] === draft && (
					<Button onClick={discard}>
						{editing ? 'Cancel edit' : 'Cancel'}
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

function PlanRow({
	project,
	state,
	task,
	onThread,
	onEdit,
}: Scope & {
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
		<section className="plan-row" data-status={status}>
			<strong>
				{task.text.length > 140 ? `${task.text.slice(0, 140)}…` : task.text}
			</strong>
			<p>
				{frequency(task.interval)} ·{' '}
				{status === 'approved'
					? 'Next run ' +
						new Date(task.due).toLocaleString(undefined, {
							dateStyle: 'medium',
							timeStyle: 'short',
						})
					: {
							running: 'Running',
							completed: 'Completed',
							paused: 'Paused',
							failed: 'Failed',
						}[status]}
			</p>
			{task.detail && status !== 'completed' && <p>{task.detail}</p>}
			<div className="task-actions">
				{(status === 'approved' || status === 'completed') && (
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
	const showEditor = draft !== undefined || !plans.length;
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
			</div>
			<p>
				Plans run only while this window stays open. Reloading or quitting
				clears them.
			</p>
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
}: Scope & {threadId: string; onManage(): void}) {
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
