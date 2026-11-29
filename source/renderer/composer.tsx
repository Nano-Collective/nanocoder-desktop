import * as React from 'react';
import type {AttachmentChip} from '@/renderer/attachments';
import {composerEnter} from '@/renderer/composer-key';
import {composerStatusCopy} from '@/renderer/composer-queue';
import {formatStashMenuLabel} from '@/renderer/draft-stash';
import {Dropdown, nextIndex} from '@/renderer/dropdown';
import {Icon} from '@/renderer/icons';
import {keyHint} from '@/renderer/overlay-model';
import {citationChipLabel} from '@/renderer/passage-citation';
import {
	idlePromptHistoryWalk,
	type PromptHistoryWalk,
	stepPromptHistory,
	syncPromptHistoryOnDraft,
} from '@/renderer/prompt-history';
import {SlashSuggestions} from '@/renderer/stream-commands';
import type {Transcript} from '@/renderer/transcript';
import {Button} from '@/renderer/ui';
import type {
	DraftStash,
	PassageCitation,
	QueuedFollowUp,
} from '@/shared/composer';
import {
	type DefaultMode,
	MAX_PROMPT_LENGTH,
	type NanocoderMode,
	type ProjectConfigSelect,
	type ProjectControls,
	type StreamCommand,
} from '@/shared/ipc';

export interface ComposerProps {
	draft: string;
	editable: boolean;
	sendReason: string | null;
	controlReason: string | null;
	projectName: string;
	projectControls: ProjectControls | null;
	mode: NanocoderMode;
	defaultMode: DefaultMode;
	modePending: boolean;
	running: boolean;
	waitingForDecision?: boolean;
	stopping: boolean;
	error?: string | null;
	commands: readonly StreamCommand[];
	context?: Transcript['context'];
	attachments?: readonly AttachmentChip[];
	onRemoveAttachment?(id: string): void;
	citations?: readonly PassageCitation[];
	onRemoveCitation?(id: string): void;
	stashes?: readonly DraftStash[];
	stashMenuOpen?: boolean;
	onToggleStashMenu?(): void;
	onCloseStashMenu?(): void;
	onRestoreStash?(stashId?: string): void;
	followUp?: QueuedFollowUp | null;
	followUpPending?: boolean;
	composerReady?: boolean;
	promptHistory?: readonly string[];
	historyScope?: string;
	inputRef?: React.RefObject<HTMLTextAreaElement | null>;
	onDraft(value: string): void;
	onSend(): void;
	onQueueFollowUp?(): void;
	onSendFollowUp?(): void;
	onRemoveFollowUp?(): void;
	onCancel(): void;
	onMode(mode: NanocoderMode): void;
	onDefault(mode: DefaultMode): void;
	onConfig(id: ProjectConfigSelect['id'], value: string): void;
}

const modes: NanocoderMode[] = [
	'normal',
	'auto-accept',
	'yolo',
	'plan',
	'architect',
];

export function Composer(props: ComposerProps) {
	const localInput = React.useRef<HTMLTextAreaElement>(null);
	const input = props.inputRef ?? localInput;
	React.useLayoutEffect(() => {
		const element = input.current;
		if (!element || element.value !== props.draft) return;
		element.style.height = 'auto';
		element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
	}, [input, props.draft]);
	const id = React.useId();
	const descriptionId = `${id}-description`;
	const helpId = `${id}-help`;
	const noteId = `${id}-note`;
	const optionsId = `${id}-options`;
	const stashListId = `${id}-stashes`;
	const stashListRef = React.useRef<HTMLUListElement>(null);
	const stashMenuRef = React.useRef<HTMLDivElement>(null);
	const [optionsOpen, setOptionsOpen] = React.useState(false);
	const [activeStash, setActiveStash] = React.useState(0);
	const [historyState, setHistoryState] = React.useState<{
		scope: string | undefined;
		walk: PromptHistoryWalk;
	}>({scope: props.historyScope, walk: idlePromptHistoryWalk});
	const citations = props.citations ?? [];
	const stashes = props.stashes ?? [];
	const hasAttachments =
		(props.attachments?.length ?? 0) > 0 || citations.length > 0;
	React.useEffect(() => {
		if (!props.stashMenuOpen || stashes.length === 0) return;
		setActiveStash(0);
		stashListRef.current?.focus();
	}, [props.stashMenuOpen, stashes.length]);
	React.useEffect(() => {
		if (!props.stashMenuOpen) return;
		const onPointerDown = (event: PointerEvent) => {
			if (
				stashMenuRef.current &&
				!stashMenuRef.current.contains(event.target as Node)
			)
				props.onCloseStashMenu?.();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown, true);
		};
	}, [props.stashMenuOpen, props.onCloseStashMenu]);
	React.useEffect(() => {
		if (props.stashMenuOpen)
			stashListRef.current?.children[
				Math.min(activeStash, stashes.length - 1)
			]?.scrollIntoView({block: 'nearest'});
	}, [activeStash, props.stashMenuOpen, stashes.length]);
	React.useEffect(() => {
		setHistoryState({
			scope: props.historyScope,
			walk: idlePromptHistoryWalk,
		});
	}, [props.historyScope]);
	React.useEffect(() => {
		if (
			historyState.walk.index !== null &&
			(hasAttachments || props.draft !== historyState.walk.recalledText)
		)
			setHistoryState({
				scope: props.historyScope,
				walk: idlePromptHistoryWalk,
			});
	}, [
		hasAttachments,
		historyState.walk.index,
		historyState.walk.recalledText,
		props.draft,
		props.historyScope,
	]);
	const activeWalk =
		historyState.scope === props.historyScope
			? syncPromptHistoryOnDraft(historyState.walk, props.draft)
			: idlePromptHistoryWalk;
	const defaultHintId = `${id}-default`;
	const missingOffers =
		'available after the first message: Nanocoder supplies model options after a session exists';
	const options = props.projectControls?.configOptions ?? [];
	const ownModel = props.projectControls?.modelScope === 'thread';
	const modelTarget = ownModel
		? `this thread in project ${props.projectName}`
		: `every thread in project ${props.projectName}`;
	const modelReason =
		props.controlReason ??
		(!props.projectControls?.modelGate.enabled
			? (props.projectControls?.modelGate.reason ?? missingOffers)
			: options.length
				? null
				: missingOffers);
	const modeReason =
		props.controlReason ??
		(!props.editable ? 'this thread cannot change mode yet' : null);
	const defaultReason =
		modeReason ??
		(props.mode === 'yolo'
			? 'yolo cannot be a project default'
			: props.mode === props.defaultMode
				? 'already the project default'
				: null);
	const draftOverLimit = props.draft.trim().length > MAX_PROMPT_LENGTH;
	const blockedReason =
		props.sendReason ??
		(!props.editable
			? 'this thread cannot accept input'
			: draftOverLimit
				? `message is over ${MAX_PROMPT_LENGTH.toLocaleString('en-US')} characters · shorten it to send`
				: null);
	const emptyDraft = !props.draft.trim();
	const canQueue =
		props.running &&
		!blockedReason &&
		!emptyDraft &&
		!props.followUpPending &&
		props.onQueueFollowUp !== undefined;
	const canSend = !props.running && !blockedReason && !emptyDraft;
	const canManualSend =
		!props.running &&
		props.editable &&
		props.sendReason === null &&
		!props.followUpPending &&
		props.onSendFollowUp !== undefined;
	const submit = () => {
		if (canSend) props.onSend();
		else if (canQueue) props.onQueueFollowUp?.();
	};
	const statusCopy = composerStatusCopy({
		running: props.running,
		waitingForDecision: props.waitingForDecision === true,
		hasQueued: props.followUp != null,
		queuedStatus: props.followUp?.status ?? null,
		sendReason: props.sendReason,
		editable: props.editable,
		draftOverLimit,
	});
	const hint = statusCopy.hint;
	const idleEmpty =
		!props.running && !blockedReason && emptyDraft && !props.followUp;
	const description = idleEmpty ? `${hint}; enter a message to send` : hint;
	const lead = modelReason ?? modeReason;
	const note = [
		lead && `${lead.replace(/\.$/, '')}.`,
		`model applies to ${ownModel ? 'this thread only' : `every thread in ${props.projectName}`}. tools in Nanocoder's alwaysAllow list still run without asking.`,
	]
		.filter(Boolean)
		.join(' ');
	const context =
		props.context &&
		Number.isFinite(props.context.used) &&
		props.context.used >= 0 &&
		Number.isFinite(props.context.size) &&
		props.context.size > 0
			? props.context
			: undefined;
	const percentage = context
		? Math.min(100, Math.round((context.used / context.size) * 100))
		: 0;
	return (
		<>
			<div className="composer-hint-row">
				<p className="gate-hint">{hint}</p>
				{props.running && (
					<Button
						variant="reject"
						className="composer-cancel"
						disabled={props.stopping}
						onClick={props.onCancel}
					>
						{props.stopping ? 'cancelling turn' : 'cancel turn'}
					</Button>
				)}
			</div>
			{props.followUp && (
				<div
					className="composer-followup"
					role="region"
					aria-label="queued follow-up"
					data-status={props.followUp.status}
				>
					<span className="composer-followup-badge">
						{props.followUp.status === 'armed' ? 'queued' : 'held'}
						{(props.followUp.citationCount ?? 0) > 0
							? ` · ${props.followUp.citationCount === 1 ? '1 citation' : `${props.followUp.citationCount} citations`}`
							: ''}
					</span>
					<span className="composer-followup-text">{props.followUp.text}</span>
					<div className="composer-followup-actions">
						<Button
							className="composer-followup-send"
							aria-label="send queued follow-up"
							disabled={!canManualSend}
							onClick={() => props.onSendFollowUp?.()}
						>
							send
						</Button>
						<Button
							className="composer-followup-remove"
							aria-label="remove queued follow-up"
							disabled={props.followUpPending}
							onClick={() => props.onRemoveFollowUp?.()}
						>
							remove
						</Button>
					</div>
				</div>
			)}
			{props.stashMenuOpen && stashes.length > 0 && (
				<div
					ref={stashMenuRef}
					className="composer-stash-menu"
					data-stash-ignore="true"
				>
					<div className="composer-stash-header">
						<span>stashed drafts</span>
						<span>{keyHint('↑↓ move · ↵ restore · esc close')}</span>
					</div>
					<ul
						ref={stashListRef}
						id={stashListId}
						className="composer-stash-list"
						role="listbox"
						tabIndex={0}
						aria-label="stashed drafts"
						aria-activedescendant={`${stashListId}-option-${Math.min(activeStash, stashes.length - 1)}`}
						onKeyDown={event => {
							if (event.key === 'Escape') {
								event.preventDefault();
								props.onCloseStashMenu?.();
								input.current?.focus();
								return;
							}
							if (event.key === 'Enter' || event.key === ' ') {
								event.preventDefault();
								const chosen =
									stashes[Math.min(activeStash, stashes.length - 1)];
								if (chosen) {
									props.onRestoreStash?.(chosen.id);
									input.current?.focus();
								}
								return;
							}
							const next = nextIndex(activeStash, event.key, stashes.length);
							if (next !== null) {
								event.preventDefault();
								setActiveStash(next);
							}
						}}
					>
						{stashes.map((stash, index) => {
							const label = formatStashMenuLabel(stash.preview, index);
							const active =
								index === Math.min(activeStash, stashes.length - 1);
							return (
								<li
									key={stash.id}
									id={`${stashListId}-option-${index}`}
									role="option"
									aria-selected={active}
									data-active={active || undefined}
									className="composer-stash-option"
									onPointerMove={() => setActiveStash(index)}
									onMouseDown={event => event.preventDefault()}
									onClick={() => {
										props.onRestoreStash?.(stash.id);
										input.current?.focus();
									}}
								>
									{label}
								</li>
							);
						})}
					</ul>
				</div>
			)}
			<form
				className="gate-composer composer"
				aria-label="composer"
				data-unavailable={!props.editable || undefined}
				onSubmit={event => {
					event.preventDefault();
					submit();
				}}
			>
				<span id={descriptionId} className="sr-only" aria-hidden="true">
					{description}
				</span>
				{((props.attachments && props.attachments.length > 0) ||
					citations.length > 0) && (
					<ul
						className="composer-attachments"
						aria-label="attached to your next message"
					>
						{citations.map(citation => {
							const label = citationChipLabel(citation.quote, citation.comment);
							return (
								<li
									key={citation.id}
									className="composer-chip composer-chip-citation"
									title={
										citation.comment
											? `${citation.quote}\n${citation.comment}`
											: citation.quote
									}
								>
									<span className="composer-chip-label">{label}</span>
									<button
										type="button"
										className="composer-chip-remove"
										aria-label={`remove ${label}`}
										onClick={() => props.onRemoveCitation?.(citation.id)}
									>
										remove
									</button>
								</li>
							);
						})}
						{props.attachments?.map(chip => (
							<li key={chip.id} className="composer-chip">
								<span className="composer-chip-label">{chip.label}</span>
								<button
									type="button"
									className="composer-chip-remove"
									aria-label={`remove ${chip.label}`}
									onClick={() => props.onRemoveAttachment?.(chip.id)}
								>
									remove
								</button>
							</li>
						))}
					</ul>
				)}
				<label className="composer-message">
					<span className="sr-only">message</span>
					<textarea
						className="composer-inactive-control"
						data-composer-input="true"
						ref={input}
						value={props.draft}
						onChange={event => {
							if (historyState.walk.index !== null)
								setHistoryState({
									scope: props.historyScope,
									walk: idlePromptHistoryWalk,
								});
							props.onDraft(event.currentTarget.value);
						}}
						onKeyDown={event => {
							const keyEvent = {
								key: event.key,
								shiftKey: event.shiftKey,
								altKey: event.altKey,
								ctrlKey: event.ctrlKey,
								metaKey: event.metaKey,
								isComposing: event.nativeEvent.isComposing,
								keyCode: event.nativeEvent.keyCode,
							};
							if (composerEnter(keyEvent)) {
								event.preventDefault();
								setHistoryState({
									scope: props.historyScope,
									walk: idlePromptHistoryWalk,
								});
								submit();
								return;
							}
							if (props.promptHistory && props.composerReady !== false) {
								const step = stepPromptHistory(activeWalk, {
									event: keyEvent,
									draft: props.draft,
									hasAttachments,
									history: props.promptHistory,
								});
								if (step.handled) {
									event.preventDefault();
									setHistoryState({
										scope: props.historyScope,
										walk: step.walk,
									});
									props.onDraft(step.draft);
								} else if (step.walk !== activeWalk) {
									setHistoryState({
										scope: props.historyScope,
										walk: step.walk,
									});
								}
							}
						}}
						disabled={!props.editable}
						placeholder={statusCopy.placeholder}
						aria-describedby={`${descriptionId} ${helpId}`}
						rows={2}
					/>
				</label>
				<SlashSuggestions
					commands={props.commands}
					draft={props.draft}
					disabled={!props.editable}
					onInsert={value => {
						if (historyState.walk.index !== null)
							setHistoryState({
								scope: props.historyScope,
								walk: idlePromptHistoryWalk,
							});
						props.onDraft(value);
						props.inputRef?.current?.focus();
					}}
				/>
				<div className="composer-control-rail">
					{options.length ? (
						options.map(option => (
							<Dropdown
								key={option.id}
								className={`composer-pill${option.id === 'model' ? ' composer-model' : ''}`}
								placement="up"
								aria-label={`${option.id} for ${modelTarget}`}
								aria-describedby={noteId}
								value={option.currentValue}
								disabled={!!modelReason}
								options={option.options.map(value => ({
									value: value.value,
									label: value.name,
								}))}
								onChange={value => props.onConfig(option.id, value)}
							/>
						))
					) : (
						<Button
							disabled
							aria-label={`model and provider for ${modelTarget}`}
							aria-describedby={noteId}
						>
							model · after first message
						</Button>
					)}
					<Dropdown
						className="composer-pill composer-mode"
						placement="up"
						aria-label="mode for this thread"
						aria-describedby={noteId}
						value={props.mode}
						disabled={!!modeReason}
						options={modes.map(mode => ({value: mode, label: mode}))}
						onChange={value => props.onMode(value as NanocoderMode)}
					/>
					<button
						type="button"
						className="composer-options-toggle"
						aria-label="mode and project default details"
						title="mode and project default"
						aria-expanded={optionsOpen}
						aria-controls={optionsId}
						onClick={() => setOptionsOpen(open => !open)}
					>
						<Icon name="more" size={16} />
					</button>
					{stashes.length > 0 && (
						<button
							type="button"
							className="composer-pill composer-stash-trigger"
							aria-label={
								stashes.length === 1
									? '1 stashed draft'
									: `${stashes.length} stashed drafts`
							}
							aria-haspopup="listbox"
							aria-expanded={props.stashMenuOpen === true}
							aria-controls={props.stashMenuOpen ? stashListId : undefined}
							disabled={!props.editable}
							onClick={() => props.onToggleStashMenu?.()}
						>
							{stashes.length === 1 ? '1 stash' : `${stashes.length} stashes`}
						</button>
					)}
					{context && (
						<span className="composer-pill composer-context">
							ctx {percentage}%
						</span>
					)}
					<Button
						className="composer-send"
						type="submit"
						aria-label={canQueue ? 'queue follow-up' : 'send'}
						data-state={
							canQueue
								? 'queue'
								: props.running
									? 'running'
									: props.editable
										? 'ready'
										: 'unavailable'
						}
						disabled={!(canSend || canQueue)}
						aria-describedby={descriptionId}
					>
						<Icon name="send" size={18} />
					</Button>
				</div>
				<p id={helpId} className="sr-only composer-help">
					<span>{keyHint('↵ send · ⇧↵ newline')}</span>
					{props.commands.length > 0 && <span>/ advertised commands</span>}
				</p>
				{props.error && <p role="alert">{props.error}</p>}
				{context && (
					<div
						className="composer-context-gauge"
						role="progressbar"
						aria-label="reported context use"
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={percentage}
						aria-valuetext={`${context.used} of ${context.size} reported context tokens`}
					>
						<span style={{width: `${percentage}%`}} />
					</div>
				)}
			</form>
			<div className="composer-options">
				<p className="sr-only">
					<span id={noteId}>{note}</span>
				</p>
				{props.modePending && (
					<p className="sr-only">{props.mode} · pending first message.</p>
				)}
				<div id={optionsId} className="gate-actions" hidden={!optionsOpen}>
					<Button
						disabled={!!defaultReason}
						aria-describedby={defaultHintId}
						onClick={() => {
							if (!defaultReason && props.mode !== 'yolo')
								props.onDefault(props.mode);
						}}
					>
						use as this project's default
					</Button>
					<p id={defaultHintId} className="gate-hint">
						project default: {props.defaultMode}
						{defaultReason ? ` · ${defaultReason}` : ''}
					</p>
				</div>
			</div>
		</>
	);
}
