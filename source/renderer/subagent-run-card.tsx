import * as React from 'react';
import type {Transcript} from '@/renderer/transcript';
import {Button} from '@/renderer/ui';
import {type TranscriptStore, useTranscriptView} from '@/renderer/use-threads';
import {subagentLabel} from '@/shared/subagents';

export const SubagentRunCard = React.memo(function SubagentRunCard({
	title,
	role,
	task,
	position,
	total,
	status,
	history = false,
	historyOutcome,
	running = false,
	stopping = false,
	outcome,
	onStopTurn,
	findId,
}: {
	title?: string | null;
	role?: string;
	task?: string | null;
	position: number;
	total: number;
	status?: string | null;
	history?: boolean;
	historyOutcome?: unknown;
	running?: boolean;
	stopping?: boolean;
	outcome?: 'completed' | 'failed' | 'cancelled';
	onStopTurn?: () => void;
	findId?: string;
}) {
	const card = React.useRef<HTMLElement>(null);
	const stopButton = React.useCallback((button: HTMLButtonElement | null) => {
		if (!button) return;
		return () => {
			if (document.activeElement === button && card.current?.isConnected) {
				card.current.focus({preventScroll: true});
			}
		};
	}, []);
	const unfinished = status === 'pending' || status === 'in_progress';
	const state = history
		? historyOutcome === 'failed' || historyOutcome === 'interrupted'
			? historyOutcome
			: historyOutcome === 'completed'
				? 'previously reported completed'
				: 'historical outcome not reported'
		: unfinished && outcome === 'cancelled'
			? 'interrupted'
			: unfinished && outcome === 'failed'
				? 'failed'
				: unfinished && !running
					? 'result not reported'
					: status === 'in_progress'
						? 'running'
						: status
							? (subagentLabel(status.replaceAll('_', ' '), 80) ??
								'state not reported')
							: 'state not reported';
	const canStop = running && !history && !outcome && unfinished && onStopTurn;
	const reportedRole = subagentLabel(role, 160);
	const name = reportedRole ?? 'subagent';
	const progress = subagentLabel(title);
	const historyError =
		history && (state === 'failed' || state === 'interrupted');
	return (
		<section
			ref={card}
			className="subagent-run-card"
			aria-label={`subagent run ${position} of ${total}: ${name}`}
			tabIndex={-1}
		>
			<div className="subagent-head">
				<span className="subagent-task">{subagentLabel(task) ?? name}</span>
				<span
					className={`subagent-state${
						historyError
							? ' subagent-status--error'
							: state === 'running'
								? ' subagent-status--running'
								: ''
					}`}
				>
					<span aria-hidden="true" className="subagent-state-glyph">
						{state === 'completed'
							? '✓'
							: state === 'failed' || (history && state === 'interrupted')
								? '✕'
								: state === 'running'
									? '●'
									: '○'}{' '}
					</span>
					{state}
				</span>
			</div>
			{progress && (
				<p className="subagent-progress">
					<span data-find-id={findId}>{progress}</span>
				</p>
			)}
			<div className="subagent-foot">
				<details className="subagent-fallback">
					<summary>Details</summary>
					<div>
						{reportedRole
							? `reported role · ${reportedRole}`
							: 'role not reported'}
					</div>
					<p>
						display-only progress · depth, elapsed time and child tool details
						were not reported.
					</p>
				</details>
				{canStop && (
					<Button
						ref={stopButton}
						disabled={stopping}
						aria-label={`stop whole turn: ${name}; stops the entire turn and all subagents`}
						onClick={onStopTurn}
					>
						{stopping ? 'stopping whole turn' : 'stop whole turn'}
					</Button>
				)}
			</div>
		</section>
	);
});

function selectRuns({items}: Transcript) {
	const runs = [];
	let currentFrom = 0;
	for (const item of items) {
		if (item.kind === 'user') currentFrom = runs.length;
		if (item.kind === 'subagent' || (item.kind === 'tool' && item.delegation))
			runs.push(item);
	}
	return {currentFrom, runs};
}

export function SubagentPanel({
	transcripts,
	running,
}: {
	transcripts: TranscriptStore;
	running: boolean;
}) {
	const {currentFrom, runs} = useTranscriptView(transcripts, selectRuns);
	if (!runs.length)
		return <p className="files-hint">No subagents in this thread.</p>;
	return runs.map((item, index) => {
		const count = {position: index + 1, total: runs.length};
		if (item.kind === 'subagent')
			return (
				<SubagentRunCard
					key={`subagent:${item.id}`}
					{...count}
					title={item.title}
					task={item.description}
					status={item.state}
				/>
			);
		if (item.kind !== 'tool' || !item.delegation) return null;
		return (
			<SubagentRunCard
				key={`tool:${item.id}`}
				{...count}
				title={item.title}
				role={item.delegation.role}
				task={item.delegation.task}
				status={item.status}
				history={item.delegation.history}
				historyOutcome={item.historyOutcome}
				running={running && index >= currentFrom}
				outcome={item.turnOutcome}
			/>
		);
	});
}
