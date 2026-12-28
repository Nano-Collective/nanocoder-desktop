import {CircleCheck, FoldVertical, Lightbulb, ListChecks} from 'lucide-react';
import * as React from 'react';
import {AgentMarkdown, LocalUrlContext} from '@/renderer/agent-markdown';
import {CopyButton, CopyContext, type CopyText} from '@/renderer/copy-button';
import {clockTime, dayLabel, timeStamp} from '@/renderer/message-time';
import {SentAttachments} from '@/renderer/sent-attachments';
import {StreamAnnouncements} from '@/renderer/stream-announcements';
import {SubagentRunCard} from '@/renderer/subagent-run-card';
import {
	isLookup,
	LookupGroup,
	ToolGroupLabel,
	type ToolItem,
	ToolLine,
} from '@/renderer/tool-activity';
import {type Transcript, type TranscriptItem} from '@/renderer/transcript';
import {
	formatProjectFileLocation,
	formatToolLocation,
	projectFileOpenLabel,
	type TranscriptFindTarget,
	transcriptFieldId,
	transcriptRowKeys,
} from '@/renderer/transcript-find';
import {
	clearTranscriptFind,
	paintTranscriptFind,
} from '@/renderer/transcript-highlights';
import {compactingContext, TurnActivity} from '@/renderer/turn-activity';
import {type ActivityRow, groupTurnWork} from '@/renderer/turn-work';
import {tokenCount} from '@/renderer/usage';

import {displayName} from '@/shared/files';
import type {
	ProjectFileLocation,
	StreamMetadata,
	StreamToolDetails,
} from '@/shared/ipc';

const ProjectFileContext = React.createContext<
	((location: ProjectFileLocation) => void) | undefined
>(undefined);

const ShowTokenUsageContext = React.createContext(false);

function ReportedMetadata({metadata}: {metadata?: StreamMetadata}) {
	const show = React.useContext(ShowTokenUsageContext);
	if (!metadata || !show) return null;
	const usage = metadata.usage;
	const tokens = usage?.totalTokens;
	const tokenLabel = tokens
		? `+${tokenCount(tokens)} tok`
		: [
				usage?.inputTokens ? `${tokenCount(usage.inputTokens)} in` : '',
				usage?.outputTokens ? `${tokenCount(usage.outputTokens)} out` : '',
			]
				.filter(Boolean)
				.join(' · ');
	return (
		<div className="stream-reported">
			{tokenLabel && (
				<span className="stream-token-chip" title="reported token usage">
					{tokenLabel}
				</span>
			)}
			{usage?.cost !== undefined && usage.cost > 0 && (
				<span>estimated cost: {usage.cost} USD</span>
			)}
			{metadata.durationMs !== undefined && (
				<span>reported duration: {metadata.durationMs} ms</span>
			)}
			{metadata.outcome && <span>{metadata.outcome}</span>}
			{metadata.artifacts?.map(artifact => (
				<span key={`${artifact.kind}:${artifact.path}`}>
					{artifact.kind}: {artifact.path} (not opened)
				</span>
			))}
		</div>
	);
}

function ToolSnippet({
	label,
	text,
	fieldId,
	folded = false,
}: {
	label: 'input' | 'output' | 'content';
	text: string;
	fieldId: string;
	folded?: boolean;
}) {
	const copy = React.useContext(CopyContext);
	const body = <pre data-find-id={fieldId}>{text}</pre>;
	return (
		<div className="stream-snippet">
			{folded ? (
				<details>
					<summary>
						<span className="stream-disclosure" aria-hidden="true" />
						{label}
					</summary>
					{body}
				</details>
			) : (
				<>
					<span className="stream-snippet-label">{label}</span>
					{body}
				</>
			)}
			{copy && text && <CopyButton copy={copy} label={label} text={text} />}
		</div>
	);
}

function ToolDetails({
	details,
	rowKey,
	failed,
	findOpen,
}: {
	details: StreamToolDetails;
	rowKey: string;
	failed: boolean;
	findOpen: boolean;
}) {
	const openFile = React.useContext(ProjectFileContext);
	const input = details.input !== undefined && (
		<ToolSnippet
			label="input"
			text={details.input}
			fieldId={transcriptFieldId(rowKey, 'tool-input')}
			folded={failed && !!details.output && !findOpen}
		/>
	);
	return (
		<div className="stream-tool-details">
			{details.locations?.map((location, index) => {
				const projectFile = location.projectFile;
				return (
					<p
						key={`${location.path}:${index}`}
						data-find-id={transcriptFieldId(rowKey, 'tool-location', index)}
					>
						{projectFile && openFile ? (
							<button
								type="button"
								className="stream-file-link"
								aria-label={projectFileOpenLabel(projectFile)}
								onClick={() => openFile(projectFile)}
							>
								{displayName(formatProjectFileLocation(projectFile))}
							</button>
						) : (
							formatToolLocation(location)
						)}
					</p>
				);
			})}
			{!failed && input}
			{details.output !== undefined && (
				<ToolSnippet
					label="output"
					text={details.output}
					fieldId={transcriptFieldId(rowKey, 'tool-output')}
				/>
			)}
			{details.content?.map((text, index) => (
				<ToolSnippet
					key={index}
					label="content"
					text={text}
					fieldId={transcriptFieldId(rowKey, 'tool-content', index)}
				/>
			))}
			{failed && input}
		</div>
	);
}

function isSubagentRun(item: TranscriptItem) {
	return (
		item.kind === 'subagent' || (item.kind === 'tool' && !!item.delegation)
	);
}

function indexStream(items: readonly TranscriptItem[], includeLast: boolean) {
	const keys = transcriptRowKeys(items);
	const runPositions: number[] = [];
	const rows: ActivityRow[] = [];
	let consecutive: ToolItem[] | undefined;
	let lookups: ToolItem[] | undefined;
	let turnStart = -1;
	let stopIndex: number | undefined;
	let lastTool: ToolItem | undefined;
	let lastFailure = -1;
	let runs = 0;
	let dayTime: number | undefined;
	for (const [index, item] of items.entries()) {
		if (isSubagentRun(item)) runs++;
		runPositions.push(runs);
		if (item.kind === 'tool' && isLookup(item)) {
			consecutive = undefined;
			if (!lookups) {
				lookups = [];
				rows.push({index, tools: lookups, lookup: true});
			}
			lookups.push(item);
		} else if (
			item.kind === 'tool' &&
			item.status === 'completed' &&
			!item.delegation &&
			!item.approvalOnly &&
			!['edit', 'delete', 'move', 'switch_mode'].includes(item.toolKind ?? '')
		) {
			lookups = undefined;
			if (!consecutive || consecutive[0].toolKind !== item.toolKind) {
				consecutive = [];
				rows.push({index, tools: consecutive});
			}
			consecutive.push(item);
		} else {
			lookups = undefined;
			consecutive = undefined;
			rows.push({index});
		}
		if (item.kind === 'failure') lastFailure = index;
		if (item.kind === 'user') {
			if (turnStart < 0) dayTime = item.at;
			turnStart = index;
			stopIndex = undefined;
			lastTool = undefined;
		}
		if (item.kind === 'tool') {
			lastTool = item;
			if (
				item.delegation &&
				!item.delegation.history &&
				!item.turnOutcome &&
				item.status === 'in_progress'
			)
				stopIndex ??= index;
		}
	}
	return {
		turnStart,
		stopIndex,
		failedRead:
			lastTool?.toolKind === 'read' && lastTool.status === 'failed'
				? lastTool.details?.locations?.[0]?.projectFile
				: undefined,
		lastFailure,
		runCount: runs,
		dayTime,
		rows: groupTurnWork(items, rows, includeLast),
		keys,
		runPositions,
	};
}

function CopyMessage({
	text,
	at,
	lastActivityAt,
}: {
	text: string;
	at?: number;
	lastActivityAt?: number;
}) {
	const time = at ?? lastActivityAt;
	const copy = React.useContext(CopyContext);
	const canCopy = copy !== undefined && text.length > 0;
	if (!canCopy && time === undefined) return null;
	return (
		<div className="stream-message-actions">
			{time !== undefined && (
				<time
					className="stream-time"
					dateTime={timeStamp(time)}
					title={at === undefined ? 'Last active' : undefined}
				>
					{at === undefined && <span className="sr-only">Last active </span>}
					{clockTime(time)}
				</time>
			)}
			{canCopy && <CopyButton copy={copy} label="text" text={text} />}
		</div>
	);
}

const StreamRow = React.memo(function StreamRow({
	rowKey,
	item,
	answerText,
	inWork,
	runPosition,
	runCount,
	streaming,
	live,
	active,
	stopping,
	onStopTurn,
	outcome,
	notice,
	findOpen,
	observeHtml,
}: {
	rowKey: string;
	item: TranscriptItem;
	answerText?: string;
	inWork: boolean;
	runPosition: number;
	runCount: number;
	streaming: boolean;
	live: boolean;
	active: boolean;
	stopping: boolean;
	onStopTurn?: () => void;
	outcome?: 'completed' | 'failed' | 'cancelled';
	notice?: React.ReactNode;
	findOpen: boolean;
	observeHtml?: StreamFind['observeHtml'];
}) {
	const openFile = React.useContext(ProjectFileContext);
	const copy = React.useContext(CopyContext);
	const htmlField = React.useCallback(
		(field: HTMLDivElement | null) =>
			field ? observeHtml?.(item, field) : undefined,
		[item, observeHtml],
	);
	let content: React.ReactNode;
	switch (item.kind) {
		case 'user': {
			const displayText = item.displayText ?? item.text;
			content = (
				<>
					{item.at !== undefined && (
						<div className="stream-author">
							<time className="stream-time" dateTime={timeStamp(item.at)}>
								{clockTime(item.at)}
							</time>
						</div>
					)}
					<CopyMessage text={item.text} />
					{displayText && (
						<div
							className="stream-plain"
							data-find-id={transcriptFieldId(rowKey, 'user')}
						>
							{displayText}
						</div>
					)}
					<SentAttachments attachmentSummary={item.attachmentSummary} />
				</>
			);
			break;
		}
		case 'agent':
			content = (
				<>
					<ReportedMetadata metadata={item.metadata} />
					<div
						className={streaming ? 'stream-cursor' : undefined}
						ref={observeHtml && htmlField}
						data-find-id={transcriptFieldId(rowKey, 'agent')}
					>
						<CopyContext.Provider value={active ? undefined : copy}>
							<AgentMarkdown text={item.text} streaming={streaming} />
						</CopyContext.Provider>
					</div>
					{answerText !== undefined && (
						<CopyMessage
							text={answerText}
							at={item.at}
							lastActivityAt={item.lastActivityAt}
						/>
					)}
				</>
			);
			break;
		case 'thought':
			content = (
				<details className="stream-reasoning" open={streaming || undefined}>
					<summary>
						<Lightbulb size={15} strokeWidth={1.75} aria-hidden="true" />
						<span
							className="stream-action-text"
							title="reasoning · reported by Nanocoder"
						>
							{streaming ? 'Thinking' : 'Reasoning'}
						</span>
						<span className="stream-disclosure" aria-hidden="true" />
					</summary>
					<p>{item.text}</p>
				</details>
			);
			break;
		case 'question-receipt':
			content = (
				<details className="question-receipt" open>
					<summary>
						<CircleCheck size={16} aria-hidden />
						{item.answers.length}{' '}
						{item.answers.length === 1 ? 'answer' : 'answers'} submitted
						<span className="stream-disclosure" aria-hidden />
					</summary>
					<ol className="question-answers">
						{item.answers.map(({title, text}, index) => (
							<li key={index}>
								<span className="question-number" aria-hidden>
									{index + 1}
								</span>
								<div>
									<bdi>{title}</bdi>
									<p dir="auto">{text}</p>
								</div>
							</li>
						))}
					</ol>
				</details>
			);
			break;
		case 'turn-metadata':
			content = (
				<>
					<div className="stream-author">turn details</div>
					<ReportedMetadata metadata={item.metadata} />
				</>
			);
			break;
		case 'failure':
			content = notice ?? (
				<>
					<span aria-hidden="true">✕ </span>failed turn: {item.text}
				</>
			);
			break;
		case 'tool': {
			if (item.delegation) {
				content = (
					<SubagentRunCard
						position={runPosition}
						total={runCount}
						title={item.title}
						role={item.delegation.role}
						task={item.delegation.task}
						status={item.status}
						history={item.delegation.history}
						historyOutcome={item.historyOutcome}
						running={active}
						stopping={stopping}
						outcome={item.turnOutcome ?? outcome}
						onStopTurn={onStopTurn}
						findId={transcriptFieldId(rowKey, 'tool-title')}
					/>
				);
				break;
			}
			const details = item.details;
			const hasDetails =
				!!details &&
				(!!details.content?.length ||
					!!details.locations?.length ||
					details.input !== undefined ||
					details.output !== undefined);
			const summary = (
				<ToolLine
					item={item}
					active={active}
					rowKey={rowKey}
					interrupted={
						outcome === 'cancelled' || item.historyOutcome === 'interrupted'
					}
					foldable={hasDetails}
				/>
			);
			content = hasDetails ? (
				<details
					open={
						(!active &&
							!inWork &&
							(item.status === 'failed' || item.status === 'cancelled')) ||
						findOpen ||
						undefined
					}
				>
					<summary>{summary}</summary>
					<ToolDetails
						details={details}
						rowKey={rowKey}
						failed={item.status === 'failed'}
						findOpen={findOpen}
					/>
				</details>
			) : (
				<div className="stream-tool-summary">{summary}</div>
			);
			break;
		}
		case 'plan':
			if (item.content.kind === 'items') {
				const {entries} = item.content;
				content = (
					<details
						className="stream-plan-details"
						open={inWork || findOpen || undefined}
					>
						<summary className="stream-action-heading">
							<ListChecks size={15} aria-hidden="true" /> Plan
							{entries.length > 0 && (
								<span className="stream-plan-count">
									{entries.filter(entry => entry.status === 'completed').length}
									/{entries.length}
								</span>
							)}
							<span className="stream-disclosure" aria-hidden="true" />
						</summary>
						<ol className="stream-plan">
							{entries.map((entry, index) => {
								const details = `${entry.status.replaceAll('_', ' ')}, ${entry.priority} priority`;
								const current =
									active && !stopping && entry.status === 'in_progress';
								return (
									<li
										key={index}
										data-status={entry.status}
										aria-current={current ? 'step' : undefined}
										title={details}
									>
										<span aria-hidden="true">{index + 1}</span>
										<span>
											{entry.content}
											<span className="sr-only">, {details}</span>
										</span>
									</li>
								);
							})}
						</ol>
					</details>
				);
				break;
			}
			content = (
				<>
					<div className="stream-action-heading">
						<ListChecks size={15} aria-hidden="true" />
						Plan
					</div>
					{item.content.kind === 'markdown' ? (
						<AgentMarkdown text={item.content.text} />
					) : item.content.projectFile && openFile ? (
						<p>
							plan file:{' '}
							<button
								type="button"
								className="stream-file-link"
								aria-label={projectFileOpenLabel(item.content.projectFile)}
								onClick={() => {
									if (item.content.kind === 'file' && item.content.projectFile)
										openFile(item.content.projectFile);
								}}
							>
								{displayName(
									formatProjectFileLocation(item.content.projectFile),
								)}
							</button>
						</p>
					) : (
						<p>
							plan file not opened: <code>{item.content.uri}</code>
						</p>
					)}
				</>
			);
			break;
		case 'notice':
			content = (
				<>
					<span aria-hidden="true">
						{item.severity === 'error'
							? '✕'
							: item.severity === 'warning'
								? '▲'
								: '○'}{' '}
					</span>
					{item.severity}: {item.title}
					{item.description && <p>{item.description}</p>}
				</>
			);
			break;
		case 'compaction': {
			const label = compactingContext(item.status)
				? active
					? 'Compacting context'
					: 'Context compaction ended'
				: item.status === 'completed' || item.status === 'done'
					? 'Context compacted'
					: `Context compaction ${item.status.replaceAll('_', ' ')}`;
			const header = (
				<>
					<FoldVertical size={15} aria-hidden="true" />
					<span className="stream-action-text">{label}</span>
				</>
			);
			content =
				item.summary || item.error ? (
					<details open={item.status === 'failed' || undefined}>
						<summary>
							{header}
							<span className="stream-disclosure" aria-hidden="true" />
						</summary>
						{item.summary && <div className="stream-plain">{item.summary}</div>}
						{item.error && <p>{item.error}</p>}
					</details>
				) : (
					<div className="stream-action-heading">{header}</div>
				);
			break;
		}
		case 'subagent':
			content = (
				<SubagentRunCard
					position={runPosition}
					total={runCount}
					title={item.title}
					task={item.description}
					status={item.state}
				/>
			);
			break;
		case 'session-message':
			content = (
				<>
					<div className="stream-author">inter-session message</div>
					<div className="stream-plain">
						{item.text || 'content not reported'}
					</div>
				</>
			);
			break;
	}
	return (
		<li
			className={`gate-message-${item.kind}`}
			data-row-key={rowKey}
			data-live={live || undefined}
			data-status={'status' in item ? item.status : undefined}
		>
			{content}
		</li>
	);
});

const streamPaintMs = 150;

// The transcript find as the stream shows it: the query, the active match and
// a revision that asks for a reveal on each step.
interface StreamFind {
	query: string;
	activeId: string | null;
	activeTarget: TranscriptFindTarget | null;
	revision: number;
	observeHtml?: (item: TranscriptItem, field: HTMLElement) => () => void;
}

export function ConversationStream({
	transcript,
	running,
	lastActivityAt,
	children,
	onStopTurn,
	stopping = false,
	outcome,
	stopReason,
	failureNotice,
	onOpenLocalUrl,
	onOpenFile,
	onReviewFile,
	onCopy,
	find,
	showTokenUsage = false,
	now = Date.now,
}: {
	transcript: Transcript;
	running: boolean;
	lastActivityAt?: string;
	children?: React.ReactNode;
	onStopTurn?: () => Promise<void>;
	stopping?: boolean;
	outcome?: 'completed' | 'failed' | 'cancelled';
	stopReason?: string;
	failureNotice?: React.ReactNode;
	onOpenLocalUrl?: (url: string) => void;
	onOpenFile?: (location: ProjectFileLocation) => void;
	onReviewFile?: (path: string) => void;
	onCopy?: CopyText;
	find?: StreamFind;
	showTokenUsage?: boolean;
	now?: () => number;
}) {
	const stop = React.useRef(onStopTurn);
	const pending = React.useRef(false);
	const [localStopping, setLocalStopping] = React.useState(false);
	const [stopError, setStopError] = React.useState('');
	React.useEffect(() => {
		stop.current = onStopTurn;
	}, [onStopTurn]);
	const stopTurn = React.useCallback(() => {
		const action = stop.current;
		if (pending.current || !action) return;
		pending.current = true;
		setLocalStopping(true);
		setStopError('');
		void (async () => {
			try {
				await action();
			} catch {
				setStopError('could not stop the turn. try again.');
			} finally {
				pending.current = false;
				setLocalStopping(false);
			}
		})();
	}, []);
	const includeLast =
		!running &&
		!stopping &&
		!transcript.permissions.length &&
		(!outcome || outcome === 'completed') &&
		(!stopReason || stopReason === 'end_turn');
	const stream = React.useMemo(
		() => indexStream(transcript.items, includeLast),
		[transcript.items, includeLast],
	);
	const reviewPath =
		!running && stopReason === 'max_turn_requests'
			? stream.failedRead?.path
			: undefined;
	const list = React.useRef<HTMLOListElement>(null);
	const findQuery = find?.query ?? '';
	const findActiveId = find?.activeId ?? null;
	const findRow = find?.activeTarget?.rowKey ?? null;
	const findField = find?.activeTarget
		? transcriptFieldId(
				find.activeTarget.rowKey,
				find.activeTarget.field,
				find.activeTarget.fieldIndex,
			)
		: null;
	const findOpenRow = find?.activeTarget?.folded ? findRow : null;
	const findRevision = find?.revision ?? 0;
	const paintedRevision = React.useRef(0);
	const findPaint = React.useRef({key: '', at: Number.NEGATIVE_INFINITY});
	// biome-ignore lint/correctness/useExhaustiveDependencies: marks are repainted when the rows change
	React.useEffect(() => {
		const scope = list.current;
		if (!scope || !findQuery) {
			clearTranscriptFind();
			return;
		}
		const scroller = scope.closest<HTMLElement>('.shell-stream-scroll');
		const shouldReveal =
			findRevision > 0 && findRevision !== paintedRevision.current;
		if (shouldReveal) {
			paintedRevision.current = findRevision;
			const field = findField
				? scope.querySelector(`[data-find-id="${CSS.escape(findField)}"]`)
				: null;
			const row = findRow
				? scope.querySelector(`[data-row-key="${CSS.escape(findRow)}"]`)
				: null;
			(field ?? row)?.scrollIntoView({block: 'center'});
		}
		let timer = 0;
		const paintMarks = () => {
			window.clearTimeout(timer);
			findPaint.current.at = performance.now();
			return paintTranscriptFind(
				scope,
				findQuery,
				findActiveId,
				scroller,
				findField,
			);
		};
		// Only a find change repaints at once. Streamed rows repaint the marks
		// at most once per interval, with a trailing repaint for the last batch.
		const key = [
			findQuery,
			findActiveId,
			findRevision,
			findRow,
			findField,
		].join('\n');
		const moved = findPaint.current.key !== key;
		const wait = findPaint.current.at + streamPaintMs - performance.now();
		findPaint.current.key = key;
		let painted: ReturnType<typeof paintMarks> = null;
		if (moved || wait <= 0) painted = paintMarks();
		else timer = window.setTimeout(paintMarks, wait);
		// A long message, code block or tool output can exceed the viewport; centre
		// the active range vertically and inside any horizontally scrollable container.
		if (shouldReveal && painted?.activeRange) {
			let scrolled = false;
			if (scroller) {
				const rangeRect = painted.activeRange.getBoundingClientRect();
				const viewRect = scroller.getBoundingClientRect();
				if (
					rangeRect.height > 0 &&
					(rangeRect.top < viewRect.top || rangeRect.bottom > viewRect.bottom)
				) {
					const delta =
						rangeRect.top -
						viewRect.top -
						(viewRect.height - rangeRect.height) / 2;
					scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
					scrolled = true;
				}
			}
			const startNode = painted.activeRange.startContainer;
			let container =
				startNode.nodeType === Node.ELEMENT_NODE
					? (startNode as HTMLElement)
					: startNode.parentElement;
			while (container && container !== scroller && scope.contains(container)) {
				if (container.scrollWidth > container.clientWidth) {
					const rangeRect = painted.activeRange.getBoundingClientRect();
					const boxRect = container.getBoundingClientRect();
					if (
						rangeRect.width > 0 &&
						(rangeRect.left < boxRect.left || rangeRect.right > boxRect.right)
					) {
						const delta =
							rangeRect.left -
							boxRect.left -
							(boxRect.width - rangeRect.width) / 2;
						container.scrollLeft = Math.max(0, container.scrollLeft + delta);
						scrolled = true;
					}
					break;
				}
				container = container.parentElement;
			}
			if (scrolled) paintMarks();
		}
		let frame = 0;
		const scheduleRepaint = () => {
			if (frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				paintMarks();
			});
		};
		if (scroller) {
			scroller.addEventListener('scroll', scheduleRepaint, {passive: true});
			window.addEventListener('resize', scheduleRepaint, {passive: true});
		}
		return () => {
			window.clearTimeout(timer);
			if (frame) cancelAnimationFrame(frame);
			scroller?.removeEventListener('scroll', scheduleRepaint);
			window.removeEventListener('resize', scheduleRepaint);
		};
	}, [
		transcript.items,
		find?.activeTarget,
		findQuery,
		findActiveId,
		findRevision,
		findRow,
		findField,
	]);
	React.useEffect(() => clearTranscriptFind, []);
	const latest = transcript.items.at(-1);
	const inlineActivity =
		running &&
		!stopping &&
		!localStopping &&
		!transcript.permissions.length &&
		(latest?.kind === 'thought' ||
			(latest?.kind === 'compaction' && compactingContext(latest.status)) ||
			(latest?.kind === 'tool' &&
				!latest.delegation &&
				!latest.approvalOnly &&
				latest.status === 'in_progress'));
	const renderRow = (index: number, inWork: boolean, answerText?: string) => {
		const item = transcript.items[index];
		if (item.kind === 'turn-metadata' && !showTokenUsage) return null;
		const key = stream.keys[index];
		return (
			<StreamRow
				key={key}
				rowKey={key}
				findOpen={findOpenRow === key}
				observeHtml={
					find &&
					item.kind === 'agent' &&
					/<|(?:`{3}|~{3})[ \t]*html?(?:\s|$)/i.test(item.text)
						? find.observeHtml
						: undefined
				}
				item={item}
				inWork={inWork}
				answerText={answerText}
				runPosition={stream.runPositions[index]}
				runCount={stream.runCount}
				active={running && index > stream.turnStart}
				live={inlineActivity && index === transcript.items.length - 1}
				outcome={index > stream.turnStart ? outcome : undefined}
				stopping={stopping || localStopping}
				onStopTurn={
					onStopTurn && stream.stopIndex === index ? stopTurn : undefined
				}
				notice={index === stream.lastFailure ? failureNotice : undefined}
				streaming={
					running &&
					(item.kind === 'agent' || item.kind === 'thought') &&
					index === transcript.items.length - 1
				}
			/>
		);
	};
	const found = find?.activeTarget?.itemIndex;
	const renderActivity = (
		{index, tools, lookup, answerText}: ActivityRow,
		inWork = false,
	) => {
		if (!tools) return renderRow(index, inWork, answerText);
		const live =
			running &&
			!stopping &&
			!localStopping &&
			!transcript.permissions.length &&
			index + tools.length === transcript.items.length;
		if (tools.length === 1 && !(lookup && live && tools[0].status !== 'failed'))
			return renderRow(index, inWork, answerText);
		const reveal =
			found !== undefined && found >= index && found < index + tools.length;
		const history = () =>
			tools.map((_, offset) => renderRow(index + offset, inWork));
		if (lookup) {
			return (
				<LookupGroup
					key={stream.keys[index]}
					tools={tools}
					live={live}
					reveal={reveal}
				>
					{history}
				</LookupGroup>
			);
		}
		return (
			<li key={stream.keys[index]} className="stream-tool-group">
				<details open={reveal || undefined}>
					<summary>
						<ToolGroupLabel tools={tools} />
					</summary>
					<ol>{history()}</ol>
				</details>
			</li>
		);
	};
	const context = transcript.context;
	const dayTime =
		stream.dayTime ??
		(lastActivityAt && stream.turnStart >= 0
			? Date.parse(lastActivityAt)
			: undefined);
	return (
		<CopyContext.Provider value={onCopy}>
			<LocalUrlContext.Provider value={onOpenLocalUrl}>
				<ProjectFileContext.Provider value={onOpenFile}>
					<ShowTokenUsageContext.Provider value={showTokenUsage}>
						<section
							className="conversation-stream"
							data-stop-reason={stopReason}
							data-empty={transcript.items.length === 0 || undefined}
						>
							{dayTime !== undefined && Number.isFinite(dayTime) && (
								<p className="stream-day-label">
									{stream.dayTime === undefined && 'Last active · '}
									<time dateTime={timeStamp(dayTime)}>
										{dayLabel(dayTime, now())}
									</time>
								</p>
							)}
							<ol
								ref={list}
								className="gate-transcript"
								aria-label="conversation"
								data-finding={!!findQuery || undefined}
							>
								{stream.rows.map(row => {
									if (!('work' in row)) return renderActivity(row);
									const reveal =
										found !== undefined &&
										found >= row.index &&
										found < row.answer;
									return (
										<li
											className="stream-work"
											key={'work:' + stream.keys[row.index]}
										>
											<details open={reveal || undefined}>
												<summary>
													{row.label}
													<span
														className="stream-disclosure"
														aria-hidden="true"
													/>
												</summary>
												<ol>
													{row.work.map(item => renderActivity(item, true))}
												</ol>
											</details>
										</li>
									);
								})}
							</ol>
							<StreamAnnouncements
								transcript={transcript}
								running={running}
								outcome={outcome}
							/>
							{stopError && <p role="alert">{stopError}</p>}
							{stopReason !== undefined && stopReason !== 'end_turn' && (
								<p className="stream-turn-note">
									{stopReason === 'cancelled'
										? 'turn interrupted'
										: 'turn stopped early'}
									{reviewPath && onReviewFile && (
										<>
											{'. '}
											<button
												type="button"
												className="stream-file-link"
												onClick={() => onReviewFile(reviewPath)}
											>
												{`Review ${displayName(reviewPath)} in Files`}
											</button>
											{' to attach it to your next message.'}
										</>
									)}
								</p>
							)}
							{transcript.mode && (
								<p className="stream-session">
									reported mode: {transcript.mode}
								</p>
							)}
							{!!transcript.config?.length && (
								<details className="stream-session">
									<summary>reported configuration</summary>
									<dl>
										{transcript.config.map(option => (
											<React.Fragment key={option.id}>
												<dt>{option.name}</dt>
												<dd>{String(option.value)}</dd>
											</React.Fragment>
										))}
									</dl>
								</details>
							)}
							{context && (
								<p className="stream-context">
									reported context: {tokenCount(context.used)} /{' '}
									{tokenCount(context.size)} tokens
									{context.cost && (
										<>
											{' '}
											· session cost: {context.cost.amount}{' '}
											{context.cost.currency}
										</>
									)}
								</p>
							)}
							{running && (
								<TurnActivity
									inline={inlineActivity}
									transcript={transcript}
									start={stream.turnStart}
									stopping={stopping || localStopping}
									now={now}
								/>
							)}
							{children}
						</section>
					</ShowTokenUsageContext.Provider>
				</ProjectFileContext.Provider>
			</LocalUrlContext.Provider>
		</CopyContext.Provider>
	);
}

// Reads the transcript itself, so a streamed reply re-renders the stream alone
// and not the app that holds it.
export function ConnectedConversationStream({
	subscribeTranscript,
	getTranscript,
	...props
}: Omit<React.ComponentProps<typeof ConversationStream>, 'transcript'> & {
	subscribeTranscript(listener: () => void): () => void;
	getTranscript(): Transcript;
}) {
	const transcript = React.useSyncExternalStore(
		subscribeTranscript,
		getTranscript,
		getTranscript,
	);
	return <ConversationStream {...props} transcript={transcript} />;
}
