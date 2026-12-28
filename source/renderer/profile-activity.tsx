import {ChevronLeft, ChevronRight, PenLine, RotateCw} from 'lucide-react';
import * as React from 'react';
import {profileDay, tokenCount} from '@/renderer/usage';
import {useUsageHistory} from '@/renderer/use-usage-history';
import {localDay} from '@/shared/usage';

type Day = ReturnType<typeof profileDay>;
const date = new Intl.DateTimeFormat(undefined, {
	month: 'short',
	day: 'numeric',
});

function time(hour: number) {
	return `${String(hour).padStart(2, '0')}:00`;
}

function turns(count: number) {
	return `${count} ${count === 1 ? 'turn' : 'turns'}`;
}

function amount({tokens, turns}: Day['hours'][number]) {
	if (!turns) return 'No turns';
	return tokens === null
		? 'No report'
		: `${tokenCount(tokens)} ${tokens === 1 ? 'token' : 'tokens'}`;
}

function DayChart({
	day,
	at,
	offset,
	onDay,
}: {
	day: Day;
	at: number;
	offset: number;
	onDay(offset: number): void;
}) {
	const [hover, setHover] = React.useState<number | null>(null);
	const [focus, setFocus] = React.useState<number | null>(null);
	const [selected, setSelected] = React.useState<number | null>(null);
	const previous = React.useRef<HTMLButtonElement>(null);
	const next = React.useRef<HTMLButtonElement>(null);
	const active = hover ?? focus ?? selected;
	const label =
		offset === 0 ? 'Today' : offset === 1 ? 'Yesterday' : date.format(at);
	const peak = Math.max(1, ...day.hours.map(hour => hour.tokens ?? 0));
	const first = day.hours.findIndex(hour => hour.turns > 0);
	const current = active === null ? day : day.hours[active];
	function move(target: number) {
		setSelected(null);
		setHover(null);
		setFocus(null);
		if (target === 0) previous.current?.focus();
		if (target === 6) next.current?.focus();
		onDay(target);
	}
	return (
		<>
			{day.reports > 0 ? (
				<div
					className="profile-hours"
					role="group"
					aria-label={`${label}, reported tokens by hour`}
				>
					{day.hours.map((hour, i) => {
						const share = (hour.tokens ?? 0) / peak;
						return (
							<button
								type="button"
								key={time(i)}
								aria-label={`${time(i)} · ${amount(hour)}${hour.turns ? ` · ${turns(hour.turns)}` : ''}`}
								aria-pressed={selected === i}
								tabIndex={i === (focus ?? selected ?? first) ? 0 : -1}
								data-active={active === i}
								data-missing={hour.tokens === null}
								onPointerEnter={event => {
									if (event.pointerType === 'mouse') setHover(i);
								}}
								onPointerLeave={() => setHover(null)}
								onFocus={event => {
									if (event.currentTarget.matches(':focus-visible'))
										setFocus(i);
								}}
								onBlur={() => setFocus(null)}
								onClick={() => {
									setSelected(selected === i ? null : i);
									setHover(null);
									setFocus(null);
								}}
								onKeyDown={event => {
									const next = {
										ArrowLeft: i - 1,
										ArrowRight: i + 1,
										Home: 0,
										End: 23,
									}[event.key];
									if (next === undefined) return;
									event.preventDefault();
									setHover(null);
									event.currentTarget.parentElement
										?.querySelectorAll('button')
										[next]?.focus();
								}}
							>
								<span
									style={
										share
											? {
													height: Math.round(5 + 34 * share),
													opacity: 0.52 + 0.48 * share,
												}
											: undefined
									}
								/>
							</button>
						);
					})}
				</div>
			) : (
				<div className="profile-quiet">
					{day.turns
						? 'No tokens reported for these turns.'
						: day.limited
							? 'Earlier activity is unavailable.'
							: offset === 0
								? 'No activity yet today.'
								: 'No activity on this day.'}
				</div>
			)}
			<div className="profile-day">
				<button
					type="button"
					ref={previous}
					aria-label="Previous day"
					disabled={offset === 6}
					onClick={() => move(offset + 1)}
				>
					<ChevronLeft size={15} aria-hidden />
				</button>
				<div aria-live="polite">
					{active === null ? label : time(active)}
					{day.reports > 0 && (
						<b
							title={
								current.reports
									? `${current.tokens?.toLocaleString()} reported tokens`
									: undefined
							}
						>
							{amount(current)}
						</b>
					)}
				</div>
				<button
					type="button"
					ref={next}
					aria-label="Next day"
					disabled={offset === 0}
					onClick={() => move(offset - 1)}
				>
					<ChevronRight size={15} aria-hidden />
				</button>
			</div>
			{day.reports > 0 && day.reports < day.turns && (
				<div className="profile-coverage">
					{day.reports} of {day.turns} turns reported tokens
				</div>
			)}
			{day.limited && day.turns > 0 && (
				<div className="profile-coverage">Only recent turns are shown.</div>
			)}
		</>
	);
}

export function ProfileActivity({
	name,
	avatar,
	onEdit,
}: {
	name: string;
	avatar: string;
	onEdit(): void;
}) {
	const edit = React.useRef<HTMLButtonElement>(null);
	React.useLayoutEffect(() => edit.current?.focus({preventScroll: true}), []);
	const {history, today, error, load} = useUsageHistory();
	const [offset, setOffset] = React.useState(0);
	const at = localDay(today, -offset);
	const day = React.useMemo(
		() => (!error && history?.enabled ? profileDay(history, at) : null),
		[history, error, at],
	);
	return (
		<>
			<div className="profile-identity">
				<img src={avatar} alt="" width={32} height={32} />
				<div>
					<strong>{name}</strong>
					{day && day.turns > 0 && (
						<small>
							{turns(day.turns)} in {day.threads}{' '}
							{day.threads === 1 ? 'chat' : 'chats'}
						</small>
					)}
				</div>
				<button
					type="button"
					ref={edit}
					className="profile-edit"
					title="Edit profile"
					aria-label="Edit profile"
					onClick={onEdit}
				>
					<PenLine size={15} aria-hidden />
				</button>
			</div>
			{day ? (
				<DayChart
					key={today}
					day={day}
					at={at}
					offset={offset}
					onDay={setOffset}
				/>
			) : (
				<div className="profile-notice" role="status">
					{error ? (
						<>
							Local activity is unavailable.
							<button type="button" onClick={() => void load()}>
								<RotateCw size={14} aria-hidden /> Try again
							</button>
						</>
					) : !history ? (
						'Loading local activity…'
					) : (
						<>
							<strong>
								{history.rows.length
									? 'Local activity is paused'
									: 'Local activity is off'}
							</strong>
							Use the chart icon below to manage local history.
						</>
					)}
				</div>
			)}
		</>
	);
}
