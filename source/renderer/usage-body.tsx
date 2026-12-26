import {ChartNoAxesCombined, Database, Monitor} from 'lucide-react';
import * as React from 'react';
import type {Transcript} from '@/renderer/transcript';
import {threadReports} from '@/renderer/usage';
import {LocalActivity, Provider} from '@/renderer/usage-activity';
import {amount, count, Tokens} from '@/renderer/usage-chart';
import {localDay, type UsageAction, type UsageHistory} from '@/shared/usage';

export interface ThreadUsage {
	title: string;
	transcript: Transcript;
}

function ThreadActivity({thread}: {thread: ThreadUsage | null}) {
	if (!thread)
		return <p className="usage-empty">Select a thread to see its usage.</p>;
	const {context} = thread.transcript;
	const {turns, latest, reports, tools} = threadReports(thread.transcript);
	const usage = latest?.usage;
	return (
		<>
			<div className="usage-title">
				<h3>{thread.title}</h3>
				<p>
					{turns.length} {turns.length === 1 ? 'message' : 'messages'} from you
					· {tools} tool {tools === 1 ? 'call' : 'calls'} · {reports} usable{' '}
					{reports === 1 ? 'report' : 'reports'}
				</p>
			</div>
			<div className="usage-cards">
				<section>
					<div className="usage-row">
						<h3>Latest usable report</h3>
						{latest && (
							<span>
								Turn {latest.index} of {turns.length}
							</span>
						)}
					</div>
					{latest ? (
						<>
							<p className="usage-figure">
								{latest.tokens === null ? (
									'Partial report'
								) : (
									<>
										<Tokens value={latest.tokens} /> <small>tokens</small>
									</>
								)}
							</p>
							<div className="usage-selection">
								<Provider name={latest.provider} /> ·{' '}
								{latest.model ?? 'Unknown model'}
							</div>
							<dl>
								<div>
									<dt>Input / output</dt>
									<dd>
										<Tokens value={usage?.inputTokens || null} /> /{' '}
										<Tokens value={usage?.outputTokens || null} />
									</dd>
								</div>
								{usage?.thoughtTokens !== undefined && (
									<div>
										<dt>Reasoning tokens</dt>
										<dd>
											<Tokens value={usage.thoughtTokens} />
										</dd>
									</div>
								)}
								{usage?.cachedReadTokens !== undefined && (
									<div>
										<dt>Cache read tokens</dt>
										<dd>
											<Tokens value={usage.cachedReadTokens} />
										</dd>
									</div>
								)}
								{usage?.cachedWriteTokens !== undefined && (
									<div>
										<dt>Cache write tokens</dt>
										<dd>
											<Tokens value={usage.cachedWriteTokens} />
										</dd>
									</div>
								)}
								<div>
									<dt>Turn estimate</dt>
									<dd>
										{latest.estimate === null
											? 'Not reported'
											: `${amount(latest.estimate)} USD`}
									</dd>
								</div>
							</dl>
							{latest.index !== turns.length && (
								<p>The newest turn has no usable report.</p>
							)}
						</>
					) : (
						<p>No usable token total reported in this conversation.</p>
					)}
				</section>
				<section>
					<h3>Session snapshot</h3>
					<dl>
						<div>
							<dt>Context window</dt>
							<dd>
								{context ? (
									<>
										<Tokens value={context.used} /> /{' '}
										<Tokens value={context.size} /> tokens
									</>
								) : (
									'Not reported'
								)}
								{context &&
									context.size > 0 &&
									context.used <= context.size && (
										<meter
											min={0}
											max={context.size}
											value={context.used}
											aria-label="Context used"
										/>
									)}
							</dd>
						</div>
						<div>
							<dt>Reported session cost</dt>
							<dd>
								{context?.cost
									? `${context.cost.amount} ${context.cost.currency}`
									: 'Not reported'}
							</dd>
						</div>
					</dl>
					<p>
						Only shown when the agent reports them. Turn tokens are not context
						usage, and estimates are not session charges.
					</p>
				</section>
			</div>
			<div className="usage-row">
				<h3>Turn history</h3>
				<span>Loaded thread · All dates</span>
			</div>
			<table className="usage-table usage-turns">
				<thead>
					<tr>
						<th>Turn</th>
						<th>Selection</th>
						<th>Model</th>
						<th>Tokens</th>
						<th>Est. USD</th>
					</tr>
				</thead>
				<tbody>
					{turns.reverse().map(turn => (
						<tr key={turn.index}>
							<td>{turn.index}</td>
							<td>
								<Provider name={turn.provider} />
							</td>
							<td>{turn.model ?? 'Unknown'}</td>
							<td>
								{turn.tokens === null ? (
									<span className="usage-missing">
										{turn.hasReport ? 'No total' : 'No report'}
									</span>
								) : (
									<Tokens value={turn.tokens} />
								)}
							</td>
							<td>{amount(turn.estimate)}</td>
						</tr>
					))}
				</tbody>
			</table>
			<p>
				Selections reflect send time, not a verified route. Replayed turns may
				lack a selection. Missing or ambiguous zero totals are not counted.
			</p>
		</>
	);
}

function useHistory() {
	const [history, setHistory] = React.useState<UsageHistory>();
	const [error, setError] = React.useState(false);
	const [pending, setPending] = React.useState(false);
	const [today, setToday] = React.useState(() => localDay(Date.now()));
	const revision = React.useRef(0);
	const load = React.useCallback(async (action?: UsageAction) => {
		const request = ++revision.current;
		if (action) setPending(true);
		try {
			const result = await (action
				? window.desktop.changeUsageHistory({action})
				: window.desktop.getUsageHistory({}));
			if (request !== revision.current) return;
			if (result.ok) {
				setHistory(result.value);
				setToday(localDay(Date.now()));
			}
			setError(!result.ok);
		} catch {
			if (request === revision.current) setError(true);
		} finally {
			if (request === revision.current) setPending(false);
		}
	}, []);
	React.useEffect(() => {
		const refresh = () => void load();
		refresh();
		const unsubscribe = window.desktop.onProjectEvent(event => {
			if (event.type === 'turn' && event.result) refresh();
		});
		window.addEventListener('focus', refresh);
		const timer = window.setTimeout(
			refresh,
			Math.max(1, localDay(today, 1) - Date.now()),
		);
		return () => {
			revision.current++;
			window.clearTimeout(timer);
			window.removeEventListener('focus', refresh);
			unsubscribe();
		};
	}, [load, today]);
	return {history, error, pending, today, load};
}

export function UsageBody({thread}: {thread: ThreadUsage | null}) {
	const [local, setLocal] = React.useState(true);
	const [manage, setManage] = React.useState(false);
	const [confirm, setConfirm] = React.useState(false);
	const {history, error, pending, today, load} = useHistory();
	const hasRows = Boolean(history?.rows.length);
	const change = async (action: UsageAction) => {
		await load(action);
		setConfirm(false);
		setManage(false);
	};
	return (
		<div className="usage">
			<div className="usage-row usage-nav">
				<div>
					<button
						type="button"
						aria-pressed={local}
						onClick={() => setLocal(true)}
					>
						Local activity
					</button>
					<button
						type="button"
						aria-pressed={!local}
						onClick={() => setLocal(false)}
					>
						Thread usage
					</button>
				</div>
				{local && hasRows && (
					<button
						type="button"
						aria-expanded={manage}
						className="usage-action"
						onClick={() => {
							setManage(!manage);
							setConfirm(false);
						}}
					>
						<Database size={15} aria-hidden />
						History {history?.enabled ? 'on' : 'paused'}
					</button>
				)}
			</div>
			<div hidden={!local}>
				{error ? (
					<p role="alert">
						Local usage is unavailable.{' '}
						<button
							className="usage-action"
							type="button"
							onClick={() => void load()}
						>
							Retry
						</button>
					</p>
				) : !history ? (
					<p role="status">Loading local activity…</p>
				) : (
					<>
						{(manage || !hasRows) && (
							<section className="usage-consent">
								{!hasRows && <ChartNoAxesCombined size={34} aria-hidden />}
								<h3>
									{!history.enabled
										? 'Track usage on this device'
										: !hasRows
											? 'Ready for your next turn'
											: 'Local history'}
								</h3>
								<p>
									Keep up to 30 days of new Desktop turns on this device. Save
									selection names, token totals and USD estimates, linked to
									each thread. No messages, provider requests or imports.
								</p>
								{history.enabled && history.since !== null && (
									<p>
										Recording since{' '}
										{new Date(history.since).toLocaleDateString()}. Pausing
										keeps past activity.
									</p>
								)}
								{confirm ? (
									<>
										<p>
											Clear all local usage history? This cannot be undone. Your
											conversations and recording preference stay unchanged.
										</p>
										<div>
											<button
												className="usage-action"
												type="button"
												onClick={() => setConfirm(false)}
											>
												Cancel
											</button>
											<button
												type="button"
												className="usage-action"
												disabled={pending}
												onClick={() => void change('clear')}
											>
												Confirm clear
											</button>
										</div>
									</>
								) : (
									<div>
										<button
											type="button"
											className="usage-action"
											disabled={pending}
											onClick={() =>
												void change(history.enabled ? 'pause' : 'enable')
											}
										>
											{history.enabled
												? 'Pause history'
												: hasRows
													? 'Resume history'
													: 'Enable history'}
										</button>
										{hasRows && (
											<button
												className="usage-action"
												type="button"
												disabled={pending}
												onClick={() => setConfirm(true)}
											>
												Clear history
											</button>
										)}
									</div>
								)}
							</section>
						)}
						{history.truncated && (
							<p role="status">
								Showing only the latest {count(history.rows.length)} recorded
								turns.
							</p>
						)}
						{hasRows && <LocalActivity rows={history.rows} today={today} />}
						<p className="usage-caption">
							<Monitor size={15} aria-hidden />
							This device only · Selections at send time, not verified routes.
							Missing reports can leave gaps.
						</p>
					</>
				)}
			</div>
			{!local && <ThreadActivity thread={thread} />}
		</div>
	);
}
