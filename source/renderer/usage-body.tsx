import * as React from 'react';
import type {Transcript} from '@/renderer/transcript';
import type {StreamUsage} from '@/shared/ipc';

export interface ThreadUsage {
	title: string;
	transcript: Transcript;
}

const tokenLabels = {
	totalTokens: 'Total tokens',
	inputTokens: 'Input tokens',
	outputTokens: 'Output tokens',
	thoughtTokens: 'Reasoning tokens',
	cachedReadTokens: 'Cache read tokens',
	cachedWriteTokens: 'Cache write tokens',
} satisfies Record<Exclude<keyof StreamUsage, 'cost'>, string>;

function Metric({label, value}: {label: string; value: string | number}) {
	return (
		<div>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}

export function UsageBody({
	thread,
}: {
	thread: ThreadUsage | null;
}): React.ReactElement {
	if (!thread)
		return <p className="dialog-note">Select a thread to see its usage.</p>;

	const {items, context} = thread.transcript;
	let prompts = 0;
	let tools = 0;
	let latestUsage: StreamUsage | undefined;
	for (const item of items) {
		if (item.kind === 'user') prompts++;
		if (item.kind === 'tool' && !item.approvalOnly) tools++;
		if (item.metadata?.usage) latestUsage = item.metadata.usage;
	}

	const usage = latestUsage;
	// ACP may fill missing input/output counts with zero on a total-only report.
	const incompleteBreakdown =
		usage?.totalTokens !== undefined &&
		usage.totalTokens > (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
	return (
		<>
			<p className="dialog-note">Loaded conversation · {thread.title}</p>
			<dl className="usage-metrics">
				<Metric label="Your messages" value={prompts} />
				<Metric label="Tool calls" value={tools} />
				{context && (
					<Metric
						label="Context window"
						value={`${context.used.toLocaleString()} / ${context.size.toLocaleString()} tokens`}
					/>
				)}
				{context?.cost && (
					<Metric
						label="Reported session cost"
						value={`${context.cost.amount} ${context.cost.currency}`}
					/>
				)}
			</dl>
			{usage ? (
				<>
					<h3>Latest usage report</h3>
					<dl className="usage-metrics">
						{Object.entries(tokenLabels).map(([key, label]) => {
							const count = usage[key as keyof typeof tokenLabels];
							if (
								count === undefined ||
								(incompleteBreakdown &&
									count === 0 &&
									(key === 'inputTokens' || key === 'outputTokens'))
							)
								return null;
							return (
								<Metric
									key={key}
									label={label}
									value={count.toLocaleString()}
								/>
							);
						})}
						{usage.cost !== undefined && (
							<Metric label="Estimated cost" value={`${usage.cost} USD`} />
						)}
					</dl>
				</>
			) : (
				<p className="dialog-note">
					No turn usage reported in this conversation.
				</p>
			)}
		</>
	);
}
