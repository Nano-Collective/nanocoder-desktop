import * as React from 'react';
import {type activity, tokenCount} from '@/renderer/usage';

type Day = ReturnType<typeof activity>['days'][number];
const metrics = ['Tokens', 'Turns', 'Estimate'] as const;
type Metric = (typeof metrics)[number];
const date = new Intl.DateTimeFormat(undefined, {
	day: 'numeric',
	month: 'short',
});

export function amount(value: number | null) {
	return value === null
		? '—'
		: value < 0.01
			? '<$0.01'
			: `$${value.toFixed(2)}`;
}

export function count(value: number | null) {
	return value === null ? '—' : value.toLocaleString();
}

export function Tokens({value}: {value: number | null}) {
	if (value === null) return '—';
	return (
		<data value={value} title={count(value)}>
			{tokenCount(value)}
		</data>
	);
}

export function Segments<T extends string>({
	choices,
	value,
	onChange,
	label,
}: {
	choices: readonly T[];
	value: T;
	onChange: (value: T) => void;
	label: string;
}) {
	return (
		<div className="usage-segments" role="group" aria-label={label}>
			{choices.map(choice => (
				<button
					key={choice}
					type="button"
					aria-pressed={choice === value}
					onClick={() => onChange(choice)}
				>
					{choice}
				</button>
			))}
		</div>
	);
}

function describe(day: Day) {
	return `${date.format(day.at)} · ${!day.turns ? 'No turns recorded' : `${count(day.turns)} turns · ${day.tokens === null ? 'No report' : `${tokenCount(day.tokens)} tokens`} · ${day.reports}/${day.turns} reported · ${day.estimate === null ? 'No estimate' : `${amount(day.estimate)} estimated (${day.priced}/${day.turns})`}`}`;
}

export function DailyChart({days}: {days: Day[]}) {
	const [metric, setMetric] = React.useState<Metric>('Tokens');
	const [cursor, setCursor] = React.useState<number | null>(null);
	const [hover, setHover] = React.useState<number | null>(null);
	const active = hover ?? cursor;
	const gradient = React.useId();
	const values = days.map(day =>
		metric === 'Tokens'
			? day.tokens
			: metric === 'Turns'
				? day.turns
				: day.estimate,
	);
	const peak = Math.max(...values.map(n => n ?? 0));
	const step = 10 ** Math.floor(Math.log10(peak / 3 || 1));
	const unit = Math.max(
		metric === 'Estimate' ? 0.001 : 1,
		Math.ceil(peak / 3 / step) * step,
	);
	const scale = unit * 3;
	const tick = (value: number) =>
		metric === 'Estimate'
			? `$${value.toFixed(unit < 0.01 ? 3 : 2)}`
			: metric === 'Tokens'
				? tokenCount(value)
				: count(value);
	const segments: {start: number; end: number; path: string}[] = [];
	const points = values.map((value, i) => {
		const x = i + 0.5;
		const y = 100 - ((value ?? 0) / scale) * 100;
		if (value !== null) {
			const previous = values[i - 1];
			const segment = segments.at(-1);
			if (previous == null || !segment)
				segments.push({start: x, end: x, path: `M${x} ${y}`});
			else {
				segment.path += ` C${i} ${100 - (previous / scale) * 100} ${i} ${y} ${x} ${y}`;
				segment.end = x;
			}
		}
		return y;
	});
	const area = segments.map(
		({start, end, path}) => `${path} L${end} 100 L${start} 100 Z`,
	);
	return (
		<section className="usage-daily" aria-label="Daily activity">
			<div className="usage-row">
				<h3>
					Daily activity{' '}
					<small>
						{date.format(days[0].at)} – {date.format(days[days.length - 1].at)}
					</small>
				</h3>
				<Segments
					choices={metrics}
					value={metric}
					onChange={setMetric}
					label="Chart metric"
				/>
			</div>
			<div className="usage-plot">
				<div className="usage-axis" aria-hidden>
					{[3, 2, 1, 0].map(n => (
						<span key={n}>{tick(unit * n)}</span>
					))}
				</div>
				<div className="usage-lines">
					<svg
						viewBox={`0 0 ${days.length} 100`}
						preserveAspectRatio="none"
						aria-hidden
					>
						<defs>
							<linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
								<stop offset="0" stopColor="currentColor" stopOpacity=".44" />
								<stop offset="1" stopColor="currentColor" stopOpacity=".025" />
							</linearGradient>
						</defs>
						{[0, 100 / 3, 200 / 3, 100].map(y => (
							<line
								key={y}
								x1="0"
								x2={days.length}
								y1={y}
								y2={y}
								vectorEffect="non-scaling-stroke"
							/>
						))}
						<path d={area.join(' ')} fill={`url(#${gradient})`} />
						<path
							d={segments.map(segment => segment.path).join(' ')}
							fill="none"
							stroke="currentColor"
							strokeWidth="2.3"
							vectorEffect="non-scaling-stroke"
						/>
					</svg>
					{days.map((day, i) => {
						const missing = values[i] === null;
						const marked = i === (active ?? days.length - 1);
						const isolated = values[i - 1] == null && values[i + 1] == null;
						return (
							<button
								type="button"
								key={day.at}
								aria-label={describe(day)}
								tabIndex={i === (cursor ?? days.length - 1) ? 0 : -1}
								onFocus={() => setCursor(i)}
								onBlur={() => setCursor(null)}
								onMouseEnter={() => setHover(i)}
								onMouseLeave={() => setHover(null)}
								onClick={() => setCursor(i)}
								onKeyDown={event => {
									const next =
										event.key === 'ArrowRight'
											? i + 1
											: event.key === 'ArrowLeft'
												? i - 1
												: event.key === 'Home'
													? 0
													: event.key === 'End'
														? days.length - 1
														: null;
									if (next === null) return;
									event.preventDefault();
									setHover(null);
									event.currentTarget.parentElement
										?.querySelectorAll('button')
										[next]?.focus();
								}}
							>
								{(missing || marked || isolated) && (
									<svg className="usage-dot" aria-hidden>
										<circle
											data-missing={missing}
											cx="50%"
											cy={`${points[i]}%`}
											r="3.5"
										/>
									</svg>
								)}
								{(i % 5 === 0 ||
									days.length === 7 ||
									i === days.length - 1) && (
									<span aria-hidden>{date.format(day.at)}</span>
								)}
							</button>
						);
					})}
				</div>
			</div>
			<p className="usage-caption">
				{active !== null && days[active]
					? describe(days[active])
					: peak === 0
						? `No ${metric.toLowerCase()} reported in this range.`
						: 'Point to a day or use the arrow keys for details.'}
			</p>
		</section>
	);
}
