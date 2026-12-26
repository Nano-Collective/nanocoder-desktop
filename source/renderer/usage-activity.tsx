import {ChevronRight, Layers, X} from 'lucide-react';
import * as React from 'react';
import {ProviderLogo} from '@/renderer/provider-logo';
import {
	activity,
	breakdown,
	type Dimension,
	dimensions,
	type RangeDays,
} from '@/renderer/usage';
import {
	amount,
	count,
	DailyChart,
	Segments,
	Tokens,
} from '@/renderer/usage-chart';
import type {UsageRow} from '@/shared/usage';

export function Provider({name}: {name: string | null}) {
	const id = name?.toLowerCase().replace(/[ .]+/g, '-') ?? '';
	return (
		<span className="usage-provider">
			<ProviderLogo id={id === 'chatgpt' ? 'chatgpt-codex' : id} />
			<span>{name ?? 'Unknown'}</span>
		</span>
	);
}

type Activity = ReturnType<typeof activity>;

function Summary({view}: {view: Activity}) {
	return (
		<dl className="usage-summary">
			<div>
				<dt>Reported tokens</dt>
				<dd>
					<Tokens value={view.tokens} />
				</dd>
				<dd>
					{count(view.reports)} of {count(view.turns)} turns reported
				</dd>
			</div>
			<div>
				<dt>Turns</dt>
				<dd>{count(view.turns)}</dd>
				<dd>
					Across {count(view.threads)}{' '}
					{view.threads === 1 ? 'thread' : 'threads'}
				</dd>
			</div>
			<div>
				<dt>Active days</dt>
				<dd>
					{view.active} <small>/ {view.days.length}</small>
				</dd>
				<dd>
					{view.peak ? (
						<>
							Peak: <Tokens value={view.peak} /> tokens
						</>
					) : (
						'No token reports'
					)}
				</dd>
			</div>
			<div>
				<dt>Estimated cost</dt>
				<dd>{amount(view.estimate)}</dd>
				<dd>
					{count(view.priced)} priced {view.priced === 1 ? 'turn' : 'turns'} ·
					USD
				</dd>
			</div>
		</dl>
	);
}

function HeatStrip({days, peak}: {days: Activity['days']; peak: number}) {
	return (
		<div className="usage-heat" aria-hidden>
			{days.map(({at, tokens}) => (
				<i
					key={at}
					data-level={
						tokens === null
							? 'missing'
							: tokens === 0
								? 0
								: Math.ceil(5 * Math.sqrt(tokens / peak))
					}
				/>
			))}
		</div>
	);
}

function Breakdown({
	view,
	dimension,
	onDimension,
	onSelect,
}: {
	view: Activity;
	dimension: Dimension;
	onDimension: (value: Dimension) => void;
	onSelect: (row: UsageRow) => void;
}) {
	const [limit, setLimit] = React.useState(20);
	const groups = breakdown(view.rows, dimension);
	const visible = groups.slice(0, limit).map(group => ({
		...group,
		days: activity(
			group.rows,
			view.days[view.days.length - 1].at,
			view.days.length as RangeDays,
		).days,
	}));
	const peak = visible.reduce(
		(max, group) => Math.max(max, ...group.days.map(day => day.tokens ?? 0)),
		0,
	);
	return (
		<section>
			<div className="usage-row">
				<h3>Breakdown</h3>
				<Segments
					choices={dimensions}
					value={dimension}
					onChange={onDimension}
					label="Group activity by"
				/>
			</div>
			<table className="usage-table usage-breakdown">
				<thead>
					<tr>
						<th>{dimension}</th>
						<th>Daily tokens</th>
						<th>Reports / turns</th>
						<th>Tokens</th>
						<th>Share</th>
						<th>Est. USD</th>
					</tr>
				</thead>
				<tbody>
					{visible.map(group => (
						<tr key={group.key}>
							<td>
								<button
									type="button"
									onClick={() => onSelect(group.rows[0])}
									title={group.label}
								>
									{dimension === 'Provider' ? (
										<Provider name={group.provider} />
									) : (
										<span>
											{group.label}
											{dimension === 'Model' && (
												<small>{group.provider ?? 'Unknown'}</small>
											)}
										</span>
									)}
									<ChevronRight size={14} aria-hidden />
								</button>
							</td>
							<td>
								<HeatStrip days={group.days} peak={peak} />
							</td>
							<td>
								{count(group.reports)} / {count(group.turns)}
							</td>
							<td>
								<Tokens value={group.tokens} />
							</td>
							<td>
								{view.tokens && group.tokens !== null
									? `${((group.tokens / view.tokens) * 100).toFixed(1)}%`
									: '—'}
							</td>
							<td title={`${group.priced} of ${group.turns} turns priced`}>
								{amount(group.estimate)}
							</td>
						</tr>
					))}
				</tbody>
			</table>
			{limit < groups.length && (
				<button
					type="button"
					className="usage-action"
					onClick={() => setLimit(limit + 20)}
				>
					Show more
				</button>
			)}
			<div className="usage-row usage-key">
				<div className="usage-heat">
					Less{' '}
					{[0, 1, 2, 3, 4, 5].map(n => (
						<i key={n} data-level={n} />
					))}{' '}
					More <i data-level="missing" /> No report
				</div>
				<span>Shares use reported tokens. Estimates are not bills.</span>
			</div>
		</section>
	);
}

export function LocalActivity({
	rows,
	today,
}: {
	rows: UsageRow[];
	today: number;
}) {
	const [period, setPeriod] = React.useState<'7 days' | '30 days'>('30 days');
	const [provider, setProvider] = React.useState<string | null | undefined>();
	const [model, setModel] = React.useState<string | null | undefined>();
	const [thread, setThread] = React.useState<string>();
	const [dimension, setDimension] = React.useState<Dimension>('Provider');
	const range = period === '7 days' ? 7 : 30;
	const providers = Array.from(new Set(rows.map(row => row.provider))).sort();
	const selectProvider = (name?: string | null) => {
		setProvider(name);
		setModel(undefined);
		setThread(undefined);
		setDimension(name === undefined ? 'Provider' : 'Model');
	};
	const view = activity(
		rows.filter(
			row =>
				(provider === undefined || row.provider === provider) &&
				(model === undefined || row.model === model) &&
				(!thread || thread === row.threadId),
		),
		today,
		range,
	);
	return (
		<>
			<div className="usage-row usage-filters">
				<div className="usage-chips">
					{model !== undefined && (
						<button
							className="usage-action"
							type="button"
							onClick={() => {
								setModel(undefined);
								setThread(undefined);
								setDimension('Model');
							}}
						>
							{model ?? 'Unknown model'}
							<X size={14} aria-label="Clear model" />
						</button>
					)}
					{thread && (
						<button
							className="usage-action"
							type="button"
							onClick={() => {
								setThread(undefined);
								setDimension('Thread');
							}}
						>
							{rows.find(row => row.threadId === thread)?.title ?? 'Thread'}
							<X size={14} aria-label="Clear thread" />
						</button>
					)}
				</div>
				<label className="usage-picker">
					<Layers size={15} aria-hidden />
					<select
						aria-label="Provider"
						value={
							provider === undefined
								? 'all'
								: String(providers.indexOf(provider))
						}
						onChange={event =>
							selectProvider(providers[Number(event.target.value)])
						}
					>
						<option value="all">All providers</option>
						{providers.map((name, index) => (
							<option key={JSON.stringify(name)} value={index}>
								{name ?? 'Unknown'}
							</option>
						))}
					</select>
				</label>
				<Segments
					choices={['7 days', '30 days'] as const}
					value={period}
					onChange={setPeriod}
					label="Activity range"
				/>
			</div>
			{!view.turns ? (
				<p className="usage-empty">No turns recorded for these filters.</p>
			) : (
				<>
					<Summary view={view} />
					<DailyChart key={period} days={view.days} />
					<Breakdown
						view={view}
						dimension={dimension}
						onDimension={setDimension}
						onSelect={row => {
							if (dimension === 'Provider') selectProvider(row.provider);
							else if (dimension === 'Model') {
								setProvider(row.provider);
								setModel(row.model);
								setDimension('Thread');
							} else {
								setThread(row.threadId);
								setDimension('Provider');
							}
						}}
					/>
				</>
			)}
		</>
	);
}
