import * as React from 'react';
import {createPortal} from 'react-dom';
import {Icon} from '@/renderer/icons';
import type {Transcript, TranscriptItem} from '@/renderer/transcript';

export const ActivityTarget = React.createContext<HTMLDivElement | null>(null);
type Progress = {done: number; total: number; title: string};

type Tool = Extract<TranscriptItem, {kind: 'tool'}>;

const toolLabels = new Map([
	['read', 'reading'],
	['edit', 'editing'],
	['search', 'searching'],
	['fetch', 'fetching'],
	['delete', 'deleting'],
	['move', 'moving'],
]);
function toolActivity(tool: Tool) {
	const title = tool.title.slice(0, 200);
	if (tool.status === 'pending') return {label: 'tool pending', detail: title};
	if (tool.delegation) return {label: 'delegating', detail: title};
	if (tool.toolKind === 'execute' || title.startsWith('execute_bash:'))
		return {
			label: 'running command',
			detail: title.replace(/^execute_bash:\s*/u, ''),
		};
	const label = toolLabels.get(tool.toolKind ?? '');
	return {
		label: label ?? 'running tool',
		detail:
			tool.toolKind === 'read' ? title.replace(/^read_file:\s*/u, '') : title,
	};
}

export function compactingContext(status: string) {
	return status === 'in_progress' || status === 'started';
}
function summarise(
	{items, permissions}: Transcript,
	start: number,
	stopping: boolean,
): {
	label: string;
	detail?: string;
	paused?: boolean;
	tools?: number;
	plan?: Progress;
} {
	let tool: Tool | undefined;
	let tools = 0;
	let delegated = false;
	let plan: Progress | undefined;
	let step: string | undefined;
	let compacting = false;
	for (let i = start + 1; i < items.length; i++) {
		const item = items[i];
		if (item.kind === 'tool' && item.delegation) delegated = true;
		if (item.kind === 'tool' && !item.approvalOnly) {
			tools++;
			if (
				item.status === 'in_progress' ||
				(item.status === 'pending' && tool?.status !== 'in_progress')
			)
				tool = item;
		}
		if (item.kind === 'compaction' && compactingContext(item.status))
			compacting = true;
		if (item.kind === 'plan') {
			const entries = item.content.kind === 'items' ? item.content.entries : [];
			const done = entries.filter(entry => entry.status === 'completed').length;

			step = entries
				.find(entry => entry.status === 'in_progress')
				?.content.slice(0, 200);
			plan = entries.length
				? {
						done,
						total: entries.length,
						title: step ?? (done === entries.length ? 'Plan complete' : 'Plan'),
					}
				: undefined;
		}
	}
	const last = items.at(-1);
	if (stopping) return {label: 'stopping', paused: true};
	if (permissions.length)
		return {
			label: permissions[0].question
				? 'waiting for your answer'
				: 'waiting for approval',
			paused: true,
		};
	const state = compacting
		? {label: 'compacting context'}
		: tool
			? toolActivity(tool)
			: {
					label:
						last?.kind === 'thought'
							? 'thinking'
							: last?.kind === 'agent' && last.text
								? 'writing'
								: step
									? 'in progress'
									: 'working',
					detail: step,
				};
	return {...state, tools: delegated ? undefined : tools, plan};
}

function Elapsed({start, now}: {start: number; now: () => number}) {
	const [time, setTime] = React.useState(now);
	React.useEffect(() => {
		const timer = window.setInterval(() => setTime(now()), 1000);
		return () => window.clearInterval(timer);
	}, [now]);
	const seconds = Math.max(0, Math.floor((time - start) / 1000));
	return (
		<span role="timer" aria-label="turn elapsed time">
			{seconds < 60
				? `${seconds}s`
				: `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`}
		</span>
	);
}

export function ContextUse({
	context,
	label,
}: {
	context: Transcript['context'];
	label: string;
}) {
	if (!context || !(context.size > 0) || !(context.used >= 0)) return null;
	const percent = Math.round((context.used / context.size) * 100);
	return (
		<span className="turn-context">
			<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
				<circle cx="8" cy="8" r="6" />
				<circle
					cx="8"
					cy="8"
					r="6"
					pathLength="100"
					strokeDasharray={`${Math.min(100, percent)} 100`}
				/>
			</svg>
			{percent}% {label}
		</span>
	);
}

export function TurnActivity({
	inline,
	transcript,
	start,
	stopping,
	now,
}: {
	inline: boolean;
	transcript: Transcript;
	start: number;
	stopping: boolean;
	now: () => number;
}) {
	const target = React.useContext(ActivityTarget);
	const {label, detail, paused, tools, plan} = summarise(
		transcript,
		start,
		stopping,
	);
	const prompt = transcript.items[start];
	const activity = (
		<section
			className="turn-activity"
			aria-label="current turn"
			data-paused={paused}
		>
			<div className="turn-activity-line">
				<span className="turn-signal" aria-hidden="true">
					<i />
					<i />
					<i />
				</span>
				<strong
					key={label}
					className={inline && !target ? 'sr-only' : undefined}
				>
					<span className="stream-action-text">{label}</span>
				</strong>
				{prompt?.kind === 'user' && prompt.at !== undefined && (
					<Elapsed key={prompt.at} start={prompt.at} now={now} />
				)}
				{tools ? (
					<span>
						{tools} {tools === 1 ? 'tool' : 'tools'}
					</span>
				) : null}

				<ContextUse context={transcript.context} label="context" />
			</div>
			{detail && detail !== plan?.title && (
				<bdi dir="auto" className={inline && !target ? 'sr-only' : undefined}>
					{detail}
				</bdi>
			)}
			{plan && (
				<div className="turn-plan">
					<Icon name="plan" size={15} />
					<span title={plan.title}>{plan.title}</span>
					<progress
						aria-label="Plan progress"
						value={plan.done}
						max={plan.total}
					/>
					<span>
						{plan.done}/{plan.total} steps
					</span>
				</div>
			)}
		</section>
	);
	return target ? createPortal(activity, target) : activity;
}
