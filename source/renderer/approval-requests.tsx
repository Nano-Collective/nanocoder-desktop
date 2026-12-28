import * as React from 'react';
import {focusedInAnotherChat} from '@/renderer/chat-focus';
import {Icon} from '@/renderer/icons';
import type {LocalTask} from '@/renderer/local-tasks';
import {QuestionPanel} from '@/renderer/question-panel';
import {ScheduleQuestion, type ScheduleScope} from '@/renderer/scheduled-tasks';
import {Button, Card} from '@/renderer/ui';
import type {
	IpcResult,
	NanocoderMode,
	PermissionOptionInfo,
	PermissionRequestInfo,
	RequestAnswer,
} from '@/shared/ipc';

const APPROVAL_EFFECT =
	'Approval lets Nanocoder try this action. It may still fail.';
const POLICY_NOTE =
	'“Allow always” changes Nanocoder’s policy. Desktop trust stays the same.';
const NO_OPTIONS = 'No options available. Cancel the turn to continue.';

type ShortcutKey = Pick<
	KeyboardEvent,
	'key' | 'repeat' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'
>;

export function shortcutOption(
	event: ShortcutKey,
	options: readonly PermissionOptionInfo[],
): PermissionOptionInfo | undefined {
	if (
		event.repeat ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey ||
		!/^[1-9]$/.test(event.key)
	)
		return undefined;
	return options[Number(event.key) - 1];
}

// Nanocoder's tool titles lead with the tool name, as in "execute_bash: ls".
const TOOL_TITLE = /^([a-z][a-z0-9_]{0,63}): /;

export function reportedToolName(title: string): string | undefined {
	return TOOL_TITLE.exec(title)?.[1];
}

export function openQuestionId(
	requests: readonly PermissionRequestInfo[],
	collapsed: ReadonlySet<string>,
): string | undefined {
	const first = requests[0];
	return first?.schedule ||
		(first?.question === true && !collapsed.has(first.id))
		? first.id
		: undefined;
}

function canFocus(
	target: HTMLElement | null | undefined,
): target is HTMLElement {
	return !!(
		target?.isConnected &&
		!target.matches(':disabled, [hidden]') &&
		target.getClientRects().length
	);
}

// Asks the DOM, not the shelf ref: a dialog focuses itself before the ref attaches.
export function isOutsideShelf(
	active: Element | null,
	body: Element | null,
): active is HTMLElement {
	return (
		active instanceof HTMLElement &&
		active !== body &&
		!active.closest('.approval-requests')
	);
}

function useApprovalFocus(
	requests: readonly PermissionRequestInfo[],
	answering: boolean,
	busy: boolean,
	questionId: string | undefined,
	fallback?: React.RefObject<HTMLElement | null>,
) {
	const container = React.useRef<HTMLDivElement>(null);
	const dialogs = React.useRef(new Map<string, HTMLDivElement>());
	const lastOutside = React.useRef<HTMLElement | null>(null);
	const origin = React.useRef<HTMLElement | null | undefined>(undefined);
	const previous = React.useRef<string | undefined>(undefined);

	React.useEffect(() => {
		const remember = () => {
			const active = document.activeElement;
			if (isOutsideShelf(active, document.body)) lastOutside.current = active;
		};
		remember();
		document.addEventListener('focusin', remember);
		return () => document.removeEventListener('focusin', remember);
	}, []);

	React.useLayoutEffect(() => {
		const firstId = requests[0]?.id;
		if (firstId && origin.current === undefined) {
			const active = document.activeElement;
			origin.current = isOutsideShelf(active, document.body)
				? active
				: lastOutside.current;
		}
		const focus = () => {
			if (answering || questionId || document.querySelector('dialog:modal'))
				return;
			if (firstId) {
				if (
					previous.current !== firstId ||
					document.activeElement === document.body
				) {
					const dialog = dialogs.current.get(firstId);
					if (dialog && focusedInAnotherChat(dialog)) {
						previous.current = firstId;
						return;
					}
					dialog?.focus({preventScroll: true});
					dialog
						?.closest('.ui-card--approval')
						?.scrollIntoView({block: 'nearest'});
				}
			} else if (origin.current !== undefined) {
				const target = canFocus(fallback?.current)
					? fallback.current
					: origin.current;
				if (canFocus(target)) {
					origin.current = undefined;
					if (!focusedInAnotherChat(target)) target.focus();
				} else if (!busy) {
					origin.current = undefined;
				}
			}
			previous.current = firstId;
		};
		focus();
		document.addEventListener('close', focus, true);
		return () => document.removeEventListener('close', focus, true);
	}, [requests, answering, busy, questionId, fallback]);

	return {container, dialogs};
}

function SourceLine({
	request,
	id,
	className,
}: {
	request: PermissionRequestInfo;
	id: string;
	className: string;
}) {
	if (request.source?.kind !== 'subagent') return null;
	return (
		<p id={`${id}-source`} className={className}>
			subagent approval · parent run not reported; an approved tool may still
			fail afterwards
		</p>
	);
}

function PermissionCard({
	children,
	request,
	position,
	total,
	mode,
	dialogRef,
	answering,
	error,
	choose,
}: {
	children: React.ReactNode;
	request: PermissionRequestInfo;
	position: number;
	total: number;
	mode: NanocoderMode;
	dialogRef: React.Ref<HTMLDivElement>;
	answering: boolean;
	error: string | undefined;
	choose(request: PermissionRequestInfo, optionId: string): void;
}) {
	const id = React.useId();
	const [selected, setSelected] = React.useState<string | null>(null);
	const choice = request.options.find(option => option.id === selected);
	const tool = reportedToolName(request.title);
	const policy = request.options.some(option => option.kind === 'allow_always');
	const describedBy = [
		`${id}-meta`,
		`${id}-command`,
		`${id}-effect`,
		...(request.source?.kind === 'subagent' ? [`${id}-source`] : []),
		...(policy ? [`${id}-policy`] : []),
	].join(' ');
	return (
		<Card
			variant="approval"
			aria-label={`permission request ${position} of ${total}`}
		>
			<div
				ref={dialogRef}
				className="approval-dialog"
				role="alertdialog"
				aria-modal="false"
				aria-labelledby={`${id}-title`}
				aria-describedby={describedBy}
				tabIndex={-1}
				onKeyDown={event => {
					if (
						answering ||
						event.nativeEvent.isComposing ||
						(event.target !== event.currentTarget &&
							!(event.target instanceof HTMLInputElement)) ||
						event.altKey ||
						event.ctrlKey ||
						event.metaKey ||
						event.shiftKey
					)
						return;
					if (
						event.target === event.currentTarget &&
						['ArrowDown', 'ArrowUp'].includes(event.key)
					) {
						event.preventDefault();
						const rows =
							event.currentTarget.querySelectorAll<HTMLInputElement>(
								'input[type=radio]',
							);
						const row =
							event.key === 'ArrowDown' ? rows[0] : rows[rows.length - 1];
						row?.focus();
						row?.click();
						return;
					}
					if (event.key === 'Enter' && !event.repeat && choice) {
						event.preventDefault();
						choose(request, choice.id);
						return;
					}
					const option = shortcutOption(event, request.options);
					if (!option) return;
					event.preventDefault();
					choose(request, option.id);
				}}
			>
				<div className="approval-body">
					<div className="approval-head">
						<h2 id={`${id}-title`}>approval required</h2>
						<p id={`${id}-meta`} className="approval-meta">
							{['Nanocoder', tool, `${mode} mode`].filter(Boolean).join(' · ')}
						</p>
					</div>
					<p id={`${id}-command`} className="approval-command">
						<code>{request.title}</code>
					</p>
					<p id={`${id}-effect`} className="approval-effect">
						{APPROVAL_EFFECT}
					</p>
					<SourceLine request={request} id={id} className="approval-effect" />
					<div
						className="approval-options"
						data-stacked={
							request.options.some(option => option.name.length > 26) ||
							undefined
						}
						role="radiogroup"
						aria-labelledby={`${id}-title`}
					>
						{request.options.map((option, index) => (
							<label key={option.id} className="approval-option">
								<input
									type="radio"
									name={id}
									value={option.id}
									checked={choice?.id === option.id}
									aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
									disabled={answering}
									onChange={() => setSelected(option.id)}
								/>
								{option.name}
								{index < 9 && <span aria-hidden="true">{index + 1}</span>}
							</label>
						))}
					</div>
					{!request.options.length && <p>{NO_OPTIONS}</p>}
					{policy && (
						<p id={`${id}-policy`} className="approval-policy">
							{POLICY_NOTE}
						</p>
					)}
				</div>
				{error && <p role="alert">{error}</p>}
				<div className="approval-toolbar">
					{children}
					<Button
						className="approval-confirm"
						disabled={!choice || answering}
						onClick={() => choice && choose(request, choice.id)}
					>
						Confirm
					</Button>
				</div>
			</div>
		</Card>
	);
}

function focusables(dialog: HTMLDialogElement) {
	return [
		...dialog.querySelectorAll<HTMLElement>(
			':is(button, input, textarea):not(:disabled)',
		),
	].filter(canFocus);
}

function ScheduleDialog({
	request,
	answering,
	error,
	choose,
	dismiss,
	scheduleScope,
	onCancel,
	stopping,
}: {
	request: PermissionRequestInfo;
	answering: boolean;
	error: string | undefined;
	choose(
		request: PermissionRequestInfo,
		optionId: string,
		task?: LocalTask,
	): void;
	dismiss(): void;
	scheduleScope?: ScheduleScope;
	onCancel?(): void;
	stopping?: boolean;
}) {
	const id = React.useId();
	const dialog = React.useRef<HTMLDialogElement>(null);
	const close = React.useRef<HTMLButtonElement>(null);
	React.useLayoutEffect(() => {
		const node = dialog.current;
		if (node && !node.open) node.showModal();
		const input = node?.querySelector<HTMLElement>('[data-autofocus]');
		(input ?? close.current)?.focus();
	}, []);
	React.useLayoutEffect(() => {
		const node = dialog.current;
		if (!answering && node?.open && !node.contains(document.activeElement))
			close.current?.focus();
	}, [answering]);
	return (
		<dialog
			ref={dialog}
			className="question-dialog schedule-question"
			role="alertdialog"
			aria-modal="true"
			aria-labelledby={`${id}-title`}
			aria-describedby={`${id}-meta`}
			onCancel={event => {
				event.preventDefault();
				dismiss();
			}}
			// Escape can close a modal dialog without a cancelable cancel event.
			onClose={dismiss}
			onKeyDown={event => {
				if (event.defaultPrevented) return;
				if (event.key === 'Escape') {
					event.preventDefault();
					dismiss();
					return;
				}
				if (event.key === 'Tab' && dialog.current) {
					const items = focusables(dialog.current);
					const first = items[0];
					const last = items.at(-1);
					if (!first || !last) return;
					const active = document.activeElement;
					if (event.shiftKey ? active === first : active === last) {
						event.preventDefault();
						(event.shiftKey ? last : first).focus();
					} else if (!dialog.current.contains(active)) {
						event.preventDefault();
						first.focus();
					}
					return;
				}
			}}
		>
			<div data-stream-announcement-host="modal" />
			<div className="question-dialog-head">
				<h2 id={`${id}-title`}>{request.title}</h2>
				<Button
					ref={close}
					className="question-dialog-close"
					aria-label="Decline proposal"
					onClick={dismiss}
				>
					<Icon name="close" size={16} />
				</Button>
			</div>
			<div className="question-dialog-body">
				{request.schedule && (
					<>
						<fieldset disabled={answering || stopping}>
							<ScheduleQuestion
								scope={scheduleScope}
								proposal={request.schedule}
								decide={task =>
									choose(request, task ? 'schedule' : 'decline', task)
								}
							/>
						</fieldset>
						<div id={`${id}-meta`} className="question-dialog-meta">
							<span>This request may expire after one minute.</span>
							{onCancel && (
								<Button disabled={answering || stopping} onClick={onCancel}>
									{stopping ? 'Cancelling…' : 'Cancel turn'}
								</Button>
							)}
						</div>
					</>
				)}
				{error && <p role="alert">{error}</p>}
			</div>
		</dialog>
	);
}

export function ApprovalRequests({
	requests,
	scheduleScope,
	mode,
	busy,
	fallbackFocus,
	showDraft = false,
	onToggleDraft,
	onCancel,
	stopping,
	onAnswer,
}: {
	requests: readonly PermissionRequestInfo[];
	scheduleScope?: ScheduleScope;
	mode: NanocoderMode;
	busy: boolean;
	fallbackFocus?: React.RefObject<HTMLElement | null>;
	showDraft?: boolean;
	onToggleDraft?(): void;
	onCancel?(): void;
	stopping?: boolean;
	onAnswer(id: string, answer: RequestAnswer): Promise<IpcResult<null>>;
}) {
	const pending = React.useRef(false);
	const [answering, setAnswering] = React.useState(false);
	const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [visibleId, setVisibleId] = React.useState<string | null>(null);
	const ordered = React.useMemo(() => {
		const visible = requests.find(request => request.id === visibleId);
		return visible
			? [visible, ...requests.filter(request => request !== visible)]
			: requests;
	}, [requests, visibleId]);
	const active = ordered[0];
	const questionId = openQuestionId(ordered, collapsed);
	React.useEffect(() => {
		if (!active) setVisibleId(null);
	}, [active]);
	const {container, dialogs} = useApprovalFocus(
		ordered,
		answering,
		busy,
		questionId,
		fallbackFocus,
	);
	React.useLayoutEffect(() => {
		if (showDraft) fallbackFocus?.current?.focus();
	}, [showDraft, fallbackFocus]);
	const [error, setError] = React.useState<{
		id: string;
		message: string;
	} | null>(null);
	const choose = async (
		request: PermissionRequestInfo,
		optionId: RequestAnswer,
		task?: LocalTask,
	) => {
		if (pending.current) return;
		pending.current = true;
		setAnswering(true);
		setError(null);
		try {
			const result = await onAnswer(request.id, optionId);
			if (!result.ok) setError({id: request.id, message: result.error.message});
			else if (task && scheduleScope)
				scheduleScope.state.setTasks(list => [task, ...list]);
		} catch {
			setError({
				id: request.id,
				message: 'could not send this choice. try again.',
			});
		} finally {
			pending.current = false;
			setAnswering(false);
		}
	};
	const toggle = (id: string) => {
		setCollapsed(current => {
			const live = new Set(requests.map(request => request.id));
			const next = new Set([...current].filter(entry => live.has(entry)));
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};
	const others = ordered.length > 1 && (
		<details key={active.id}>
			<summary>
				{ordered.length - 1} more{' '}
				{ordered.length === 2 ? 'request' : 'requests'}
			</summary>
			{ordered.slice(1).map(request => (
				<Button
					key={request.id}
					disabled={answering}
					onClick={() => setVisibleId(request.id)}
				>
					{request.title}
				</Button>
			))}
		</details>
	);
	return active ? (
		<div
			className="approval-requests"
			ref={container}
			data-show-draft={showDraft}
		>
			{active.schedule ? (
				<ScheduleDialog
					key={active.id}
					request={active}
					scheduleScope={scheduleScope}
					stopping={stopping}
					onCancel={onCancel}
					answering={answering}
					error={error?.id === active.id ? error.message : undefined}
					choose={choose}
					dismiss={() => void choose(active, 'decline')}
				/>
			) : active.question ? (
				<QuestionPanel
					key={active.id}
					request={active}
					busy={answering || !!stopping}
					error={error?.id === active.id ? error.message : undefined}
					expanded={!!questionId}
					toggle={() => toggle(active.id)}
					onCancel={onCancel}
					submit={answer => void choose(active, answer)}
				>
					{others}
				</QuestionPanel>
			) : (
				<PermissionCard
					key={active.id}
					request={active}
					position={requests.indexOf(active) + 1}
					total={requests.length}
					mode={mode}
					dialogRef={node => {
						if (node) dialogs.current.set(active.id, node);
						else dialogs.current.delete(active.id);
					}}
					answering={answering}
					error={error?.id === active.id ? error.message : undefined}
					choose={choose}
				>
					{others}
					{onToggleDraft && (
						<Button
							aria-expanded={showDraft}
							aria-label={showDraft ? 'Hide saved draft' : 'Show saved draft'}
							onClick={onToggleDraft}
						>
							{showDraft ? 'Hide draft' : 'Show draft'}
						</Button>
					)}
					{onCancel && (
						<Button
							aria-label="cancel turn"
							disabled={stopping || answering}
							onClick={onCancel}
						>
							{stopping ? 'Cancelling…' : 'Cancel turn'}
						</Button>
					)}
				</PermissionCard>
			)}
		</div>
	) : null;
}
