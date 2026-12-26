import {
	FileImage,
	FilePlus,
	ImagePlus,
	ListPlus,
	Paperclip,
	Pencil,
	Replace,
	Square,
} from 'lucide-react';
import * as React from 'react';
import {draftPicture} from '@/renderer/attachment-previews';
import type {AttachmentChip, EditableImage} from '@/renderer/attachments';
import {useComposerFiles} from '@/renderer/composer-files';
import {composerEnter} from '@/renderer/composer-key';
import {
	ModelPicker,
	ModePicker,
	ProviderPicker,
} from '@/renderer/composer-pickers';
import {composerStatusCopy} from '@/renderer/composer-queue';
import {stashCountLabel} from '@/renderer/draft-stash';
import {Dropdown, type DropdownOption} from '@/renderer/dropdown';
import {Icon} from '@/renderer/icons';
import {modelControls, needsProviderSetup} from '@/renderer/model-controls';

import {keyHint} from '@/renderer/overlay-model';
import {
	idlePromptHistoryWalk,
	type PromptHistoryWalk,
	stepPromptHistory,
	syncPromptHistoryOnDraft,
} from '@/renderer/prompt-history';
import {ProviderDialog} from '@/renderer/provider-dialog';
import {SlashSuggestions} from '@/renderer/stream-commands';
import type {Transcript} from '@/renderer/transcript';
import {Button} from '@/renderer/ui';
import {type CitationOptions, useCitations} from '@/renderer/use-citations';
import {useDictation} from '@/renderer/use-dictation';
import {usePictureInput} from '@/renderer/use-picture-input';
import type {DraftStash, QueuedFollowUp} from '@/shared/composer';
import {
	type DefaultMode,
	MAX_PROMPT_LENGTH,
	type NanocoderMode,
	type ProjectConfigSelect,
	type ProjectControls,
	type PromptImage,
	type StreamCommand,
} from '@/shared/ipc';

export interface ComposerScope {
	value: string;
	options: readonly DropdownOption[];
	disabled?: boolean;
	onChange(projectId: string): void;
	onAddFolder?(): void;
	addFolderReason?: string;
}

export interface ComposerProps {
	citations?: CitationOptions;
	projectId?: string | null;
	sideChat?: boolean;
	standalone?: boolean;
	loadingConversation?: boolean;
	startupStatus?: React.ReactNode;
	active?: boolean;
	emptyThread?: boolean;
	scope?: ComposerScope;
	onOpenFiles?(): void;
	onOpenFolderForFiles?(): void;
	openFolderReason?: string;
	terminalProviderSetup?: boolean;
	onAttachFile?(path: string): void;
	onPicture?(image: PromptImage): void;
	onEditImage?(source: EditableImage): void;
	filesDisabledReason?: string;
	draft: string;
	editable: boolean;
	sendReason: string | null;
	onReconnect?(): void;
	onProviderAdded?(
		preset: string,
		model?: string,
		target?: {projectId?: string; adopt?: boolean},
	): Promise<string | null>;
	onPrepareModels?(): Promise<void>;
	modelsLoading?: boolean;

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
	followUp?: QueuedFollowUp | null;
	followUpPending?: boolean;
	stashes?: readonly DraftStash[];
	stashMenuOpen?: boolean;
	onStashMenuOpenChange?(open: boolean): void;
	onRestoreStash?(stashId: string): void;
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
	onDefault?(mode: DefaultMode): void;
	onConfig(id: ProjectConfigSelect['id'], value: string): void;
}

function DraftImage({
	image,
	label,
	projectId,
}: {
	image: EditableImage;
	label: string;
	projectId?: string | null;
}) {
	const [loaded, setLoaded] = React.useState<{
		image: EditableImage;
		src: string;
	}>();
	React.useEffect(() => {
		if (image.kind !== 'file' || !projectId) return;
		let active = true;
		void draftPicture(image, projectId).then(picture => {
			if (active && picture)
				setLoaded({
					image,
					src: `data:${picture.mimeType};base64,${picture.data}`,
				});
		});
		return () => {
			active = false;
		};
	}, [image, projectId]);
	const src =
		image.kind === 'image'
			? `data:${image.mimeType};base64,${image.data}`
			: loaded?.image === image
				? loaded.src
				: undefined;
	return src ? (
		<img width="64" height="64" alt={label} src={src} />
	) : (
		<>
			<Icon name="file" size={14} />
			<span className="composer-chip-label">{label}</span>
		</>
	);
}

export function Composer(props: ComposerProps) {
	const localInput = React.useRef<HTMLTextAreaElement>(null);
	const picker = React.useRef<HTMLInputElement>(null);
	const menuId = React.useId();
	const menu = React.useRef<HTMLDivElement>(null);
	const input = props.inputRef ?? localInput;
	React.useLayoutEffect(() => {
		const element = input.current;
		if (props.sideChat || !element) return;
		if (!props.draft || props.waitingForDecision) {
			element.style.height = '';
			return;
		}
		element.style.height = 'auto';
		element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
	}, [input, props.draft, props.sideChat, props.waitingForDecision]);
	const attachmentList = React.useRef<HTMLUListElement>(null);
	const attachmentCount = props.attachments?.length ?? 0;
	const lastAttachment = props.attachments?.at(-1);
	const lastId = lastAttachment?.id;
	const pageUrl = lastAttachment?.page?.url;
	const previous = React.useRef({count: 0, lastId, pageUrl});
	React.useLayoutEffect(() => {
		const before = previous.current;
		previous.current = {count: attachmentCount, lastId, pageUrl};
		const list = attachmentList.current;
		// Removals can change the index-based IDs of the remaining chips.
		if (
			!list ||
			attachmentCount < before.count ||
			(attachmentCount === before.count &&
				lastId === before.lastId &&
				pageUrl === before.pageUrl)
		)
			return;
		if (list.clientHeight) {
			list.scrollTop = list.scrollHeight;
			return;
		}
		// An approval can hide the mounted draft until the user expands it.
		const observer = new ResizeObserver(() => {
			if (!list.clientHeight) return;
			list.scrollTop = list.scrollHeight;
			observer.disconnect();
		});
		observer.observe(list);
		return () => observer.disconnect();
	}, [attachmentCount, lastId, pageUrl]);
	const id = React.useId();
	const descriptionId = `${id}-description`;
	const helpId = `${id}-help`;
	const noteId = `${id}-note`;
	const optionsId = `${id}-options`;
	const [optionsOpen, setOptionsOpen] = React.useState(false);
	const stashes = props.stashes ?? [];
	const stashSlot = React.useRef<HTMLDivElement>(null);
	const stashMenuOpen = props.stashMenuOpen === true;
	const stashOpenedFromInput = React.useRef(false);
	React.useEffect(() => {
		// A list opened by the shortcut moves focus to its trigger, where the arrow keys work.
		if (!stashMenuOpen) return;
		stashOpenedFromInput.current = document.activeElement === input.current;
		stashSlot.current
			?.querySelector<HTMLButtonElement>('[role="combobox"]')
			?.focus();
	}, [input, stashMenuOpen]);
	const [historyState, setHistoryState] = React.useState<{
		scope: string | undefined;
		walk: PromptHistoryWalk;
	}>({scope: props.historyScope, walk: idlePromptHistoryWalk});
	const hasAttachments = (props.attachments?.length ?? 0) > 0;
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
	const [preparing, setPreparing] = React.useState(false);
	const [pickerRequest, setPickerRequest] = React.useState<{
		scope?: string;
	} | null>(null);
	const modelHelp = React.useRef<HTMLDivElement>(null);
	const modelButton = React.useRef<HTMLButtonElement>(null);
	const modelHelpId = React.useId();
	const missingOffers =
		'available after the first message: Nanocoder supplies model options after a session exists';
	const options = props.projectControls?.configOptions ?? [];
	const [setup, setSetup] = React.useState<string | null>(null);
	const setupOpener = React.useRef<HTMLElement | null>(null);
	const openSetup = (projectId: string | null, opener?: HTMLElement | null) => {
		if (!projectId) return;
		setupOpener.current =
			opener ??
			(document.activeElement instanceof HTMLElement
				? document.activeElement
				: null);
		setSetup(projectId);
	};
	React.useEffect(() => {
		const opener = setupOpener.current;
		if (setup !== null || !opener) return;
		setupOpener.current = null;
		// Adding a provider replaces the inline button, so the draft takes focus instead.
		(opener.isConnected ? opener : input.current)?.focus();
	}, [setup, input]);
	const controls = modelControls(options);
	const {projectControls} = props;
	const effort = controls.find(
		c => c.id === 'reasoning_effort' && c.options.length,
	);
	const provider = controls.find(c => c.id === 'provider');
	if (provider && projectControls) {
		let action = 'add-provider';
		while (provider.options.some(o => o.value === action)) action += '-';
		provider.options.push({
			value: action,
			label: '+ Add provider',
			select: () => openSetup(projectControls.projectId),
		});
	}
	const needsProvider = needsProviderSetup(projectControls);
	const ownModel = props.projectControls?.modelScope === 'thread';
	const modelTarget = props.standalone
		? ownModel
			? 'this standalone thread'
			: 'standalone threads'
		: ownModel
			? `this thread in project ${props.projectName}`
			: `every thread in project ${props.projectName}`;
	const modelReason =
		props.controlReason ??
		(!props.projectControls?.modelGate.enabled
			? (props.projectControls?.modelGate.reason ?? missingOffers)
			: options.length
				? null
				: missingOffers);
	const model = controls.find(c => c.id === 'model');
	const modelPicker = model ?? provider;
	const requested =
		pickerRequest !== null &&
		pickerRequest.scope === props.historyScope &&
		props.active !== false;
	const waitingForModels = props.modelsLoading && !modelPicker;
	React.useLayoutEffect(() => {
		if (!pickerRequest) return;
		if (!requested || props.error || needsProvider) {
			setPickerRequest(null);
			return;
		}
		// A project event can supersede the preparation read with a newer one.
		if (waitingForModels) return;
		if (props.controlReason) {
			setPickerRequest(null);
			return;
		}
		if (!modelPicker) {
			modelButton.current?.focus({preventScroll: true});
			modelHelp.current?.showPopover();
			setPickerRequest(null);
		}
	}, [
		pickerRequest,
		requested,
		waitingForModels,
		modelPicker,
		props.controlReason,
		props.error,
		needsProvider,
	]);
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
		(needsProvider ? projectControls?.modelGate.reason : null) ??
		(!props.editable
			? 'this thread cannot accept input'
			: draftOverLimit
				? `message is over ${MAX_PROMPT_LENGTH.toLocaleString('en-US')} characters · shorten it to send`
				: null);
	const emptyDraft = !props.draft.trim();
	const cancelLabel = props.stopping
		? 'cancelling turn'
		: props.sideChat
			? 'Stop side chat'
			: 'cancel turn';
	const queueLabel = props.followUp ? 'replace follow-up' : 'queue follow-up';
	const ready =
		props.active !== false && props.editable && !props.waitingForDecision;
	const pictures = usePictureInput(
		props.historyScope,
		props.attachments,
		props.editable && props.active !== false && !props.filesDisabledReason
			? props.onPicture
			: undefined,
	);
	const cite = useCitations(
		input,
		props,
		ready,
		!props.running && !blockedReason && !pictures.pending,
	);
	const voice = useDictation(
		input,
		props.historyScope,
		cite.value,
		ready,
		cite.change,
	);
	const available =
		props.editable &&
		!voice.active &&
		props.active !== false &&
		!props.filesDisabledReason;
	const files = useComposerFiles(
		input,
		available && props.onAttachFile ? (props.projectId ?? null) : null,
		props.historyScope,
		cite.value,
		cite.change,
		props.onAttachFile,
	);
	const canQueue =
		!pictures.pending &&
		!voice.active &&
		props.running &&
		!blockedReason &&
		!emptyDraft &&
		!props.followUpPending &&
		props.onQueueFollowUp !== undefined;
	const canSend =
		!pictures.pending &&
		!voice.active &&
		!props.running &&
		!blockedReason &&
		!emptyDraft;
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
		queuedStatus: props.followUp?.status ?? null,
		sendReason: blockedReason,
		editable: props.editable,
		draftOverLimit,
	});
	const draftOnly = props.running && props.sideChat && !props.onQueueFollowUp;
	const hint =
		draftOnly && !blockedReason
			? 'You can send this draft once the turn ends.'
			: statusCopy.hint;
	const idleEmpty =
		!props.running && !blockedReason && emptyDraft && !props.followUp;
	const description = idleEmpty ? `${hint}; enter a message to send` : hint;
	const lead = modelReason ?? modeReason;
	const modelScopeCopy = ownModel
		? 'this thread only'
		: props.standalone
			? 'standalone threads'
			: `every thread in ${props.projectName}`;
	const note = [
		lead && `${lead.replace(/\.$/, '')}.`,
		`model applies to ${modelScopeCopy}. tools in Nanocoder's alwaysAllow list still run without asking.`,
	]
		.filter(Boolean)
		.join(' ');
	const canAddProviderInOptions =
		!needsProvider &&
		!provider &&
		Boolean(projectControls?.providerSetup || projectControls?.canAddProvider);
	const hasOptions = Boolean(props.onDefault || canAddProviderInOptions);
	const providerHintInScopeRow = Boolean(
		props.emptyThread &&
			props.scope &&
			!props.loadingConversation &&
			!props.startupStatus &&
			needsProvider &&
			!props.sendReason &&
			!draftOverLimit &&
			!props.onReconnect,
	);
	const context =
		props.context &&
		Number.isFinite(props.context.used) &&
		props.context.used >= 0 &&
		Number.isFinite(props.context.size) &&
		props.context.size > 0
			? props.context
			: undefined;
	const contextDescription = context
		? `${context.used} of ${context.size} reported context tokens`
		: undefined;
	const percentage = context
		? Math.min(100, Math.round((context.used / context.size) * 100))
		: 0;
	return (
		<>
			{projectControls && setup === projectControls.projectId && (
				<ProviderDialog
					key={props.historyScope}
					controls={projectControls}
					standalone={props.standalone}
					onAdded={props.onProviderAdded}
					onClose={() => setSetup(null)}
				/>
			)}
			{voice.notice}
			{!voice.active && cite.tools}
			{pictures.error && (
				<p className="composer-alert" role="alert">
					{pictures.error}
				</p>
			)}
			{props.error && (
				<p className="composer-alert" role="alert">
					{props.error}
				</p>
			)}
			{!props.loadingConversation &&
				(props.startupStatus ??
					(blockedReason && !providerHintInScopeRow && (
						<div className="composer-hint-row">
							<p className="gate-hint">{hint}</p>
							{props.onReconnect && (
								<button
									type="button"
									className="composer-reconnect"
									onClick={props.onReconnect}
								>
									Reconnect
								</button>
							)}
						</div>
					)))}
			{props.emptyThread && !props.scope && (
				<p className="composer-project">
					<Icon name={props.standalone ? 'thread' : 'folder'} />
					{props.projectName}
				</p>
			)}
			<form
				{...pictures.events}
				className={props.sideChat ? 'composer' : 'gate-composer composer'}
				aria-label={props.sideChat ? 'Side chat composer' : 'composer'}
				data-decision-draft={props.waitingForDecision || undefined}
				data-unavailable={!props.editable || undefined}
				onSubmit={event => {
					event.preventDefault();
					submit();
				}}
			>
				{pictures.dragging && (
					<div className="composer-drop">Drop to attach to this draft</div>
				)}
				{pictures.pending && (
					<div role="status" className="dictation-status">
						Attaching image…
					</div>
				)}
				{files.popup}
				{props.followUp && (
					<section
						className="composer-followup"
						aria-label="queued follow-up"
						data-status={props.followUp.status}
					>
						<div className="composer-followup-body">
							<div className="composer-followup-status">
								<strong>
									{props.followUp.status === 'armed' ? 'Queued' : 'Held'}
								</strong>{' '}
								<span>{statusCopy.followUpHint}</span>
							</div>
							<p className="composer-followup-text">{props.followUp.text}</p>
						</div>
						<div className="composer-followup-actions">
							<Button
								className="composer-followup-remove"
								aria-label="remove queued follow-up"
								disabled={props.followUpPending}
								onClick={() => props.onRemoveFollowUp?.()}
							>
								remove
							</Button>
							{!props.running && (
								<Button
									className="composer-followup-send"
									disabled={!canManualSend}
									onClick={() => props.onSendFollowUp?.()}
								>
									send follow-up
								</Button>
							)}
						</div>
					</section>
				)}
				<span id={descriptionId} className="sr-only" aria-hidden="true">
					{description}
				</span>
				{props.attachments && props.attachments.length > 0 && (
					<ul
						ref={attachmentList}
						className="composer-attachments"
						aria-label="attached to your next message"
					>
						{props.attachments.map(chip => (
							<li
								key={chip.id}
								className="composer-chip"
								data-page={chip.page ? true : undefined}
							>
								{chip.image ? (
									<button
										type="button"
										className="composer-edit-image"
										aria-label={`Edit image ${chip.label}`}
										title={`Edit image ${chip.label}`}
										disabled={!props.onEditImage}
										onClick={() =>
											chip.image && props.onEditImage?.(chip.image)
										}
									>
										<DraftImage
											image={chip.image}
											label={chip.label}
											projectId={props.projectId}
										/>
										<Pencil size={13} aria-hidden="true" />
									</button>
								) : (
									<>
										<Icon name={chip.page ? 'browser' : 'file'} size={14} />
										{chip.page ? (
											<span className="composer-page-label">
												<strong>{chip.page.title}</strong>
												<span>{chip.page.origin}</span>
											</span>
										) : (
											<span className="composer-chip-label">{chip.label}</span>
										)}
									</>
								)}
								<button
									type="button"
									className="composer-chip-remove"
									aria-label={`remove ${chip.label}`}
									onClick={() => props.onRemoveAttachment?.(chip.id)}
								>
									<Icon name="close" size={14} />
								</button>
							</li>
						))}
					</ul>
				)}
				<div className="composer-message">
					<label className="sr-only" htmlFor={`${id}-message`}>
						{props.sideChat ? 'Side chat message' : 'message'}
					</label>
					<textarea
						id={`${id}-message`}
						data-citation-scope={props.historyScope}
						{...files.attributes}
						onSelect={event => {
							files.attributes.onSelect(event);
							cite.remember(event.currentTarget);
						}}
						onCopy={cite.clipboard}
						onCut={cite.clipboard}
						onScroll={cite.onScroll}
						onBlur={files.close}
						onCompositionStart={files.close}
						onCompositionEnd={event => files.update(event.currentTarget)}
						onPaste={event => {
							const hasImage = Array.from(event.clipboardData.files).some(
								file => file.type.startsWith('image/'),
							);
							if (hasImage && props.onPicture) {
								event.preventDefault();
								pictures.receive(event.clipboardData.files);
							}
						}}
						readOnly={voice.active}
						className="composer-inactive-control"
						data-region-focus-target=""
						ref={input}
						value={voice.value}
						onChange={event => {
							cite.remember(event.currentTarget);
							if (!(event.nativeEvent as InputEvent).isComposing)
								files.update(event.currentTarget);
							if (historyState.walk.index !== null)
								setHistoryState({
									scope: props.historyScope,
									walk: idlePromptHistoryWalk,
								});
							cite.change(
								event.currentTarget.value,
								event.currentTarget.selectionStart,
							);
						}}
						onKeyDown={event => {
							if (voice.active || files.keyDown(event) || cite.keyDown(event))
								return;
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
							if (props.promptHistory) {
								const step = stepPromptHistory(activeWalk, {
									event: keyEvent,
									draft: props.draft,
									hasAttachments: (props.attachments?.length ?? 0) > 0,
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
						placeholder={
							props.waitingForDecision
								? 'Draft a follow-up…'
								: props.emptyThread && !props.running
									? 'Describe a task or ask a question…'
									: statusCopy.placeholder
						}
						aria-describedby={`${descriptionId} ${helpId}`}
						rows={props.sideChat || props.running ? 1 : 2}
					/>
					{!voice.active && cite.overlay}
				</div>
				{props.attachments?.some(chip => chip.image) && (
					<div className="composer-image-names">
						{props.attachments.map(
							({id, image, label}) =>
								image && (
									<button
										type="button"
										key={id}
										disabled={!props.onEditImage}
										onClick={() => props.onEditImage?.(image)}
									>
										<FileImage size={13} aria-hidden="true" />
										<span>{label}</span>
									</button>
								),
						)}
					</div>
				)}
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
						input.current?.focus();
					}}
				/>
				<div className="composer-control-rail">
					<div className="composer-control-group composer-input-actions">
						{(props.onOpenFiles ||
							props.onPicture ||
							props.filesDisabledReason) && (
							<>
								<Button
									aria-label="Add attachment"
									title={props.filesDisabledReason ?? 'Add attachment'}
									disabled={!!props.filesDisabledReason}
									aria-description={props.filesDisabledReason}
									popoverTarget={menuId}
								>
									<Icon name="plus" />
								</Button>
								<div
									id={menuId}
									ref={menu}
									popover="auto"
									className="dropdown-list attachment-menu"
								>
									{available && props.onAttachFile && (
										<Button
											onClick={() => {
												menu.current?.hidePopover();
												files.start();
											}}
										>
											<Paperclip size={16} aria-hidden="true" />
											Project files <kbd>@</kbd>
										</Button>
									)}
									{props.onOpenFiles && (
										<Button
											onClick={() => {
												menu.current?.hidePopover();
												props.onOpenFiles?.();
											}}
										>
											<FilePlus size={16} aria-hidden="true" />
											Attach file
										</Button>
									)}
									{props.onOpenFolderForFiles && (
										<Button
											disabled={!!props.openFolderReason}
											title={props.openFolderReason}
											onClick={() => {
												menu.current?.hidePopover();
												props.onOpenFolderForFiles?.();
											}}
										>
											<Icon name="folderOpen" />
											Open folder for files
										</Button>
									)}
									{props.onPicture && (
										<Button
											onClick={() => {
												menu.current?.hidePopover();
												picker.current?.click();
											}}
										>
											<ImagePlus size={16} aria-hidden="true" />
											Attach picture
										</Button>
									)}
								</div>
								<input
									hidden
									type="file"
									accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif,image/x-icon"
									ref={picker}
									onChange={event => {
										if (event.target.files)
											pictures.receive(event.target.files);
										event.target.value = '';
										input.current?.focus();
									}}
								/>
							</>
						)}
						<ModePicker
							key={props.historyScope}
							mode={props.mode}
							defaultMode={props.defaultMode}
							label={props.sideChat ? 'Side chat mode' : 'mode for this thread'}
							noteId={noteId}
							disabled={!!modeReason}
							onMode={props.onMode}
							onDefault={props.onDefault}
						/>
						{hasOptions && (
							<button
								type="button"
								className="composer-options-toggle"
								aria-label={
									props.onDefault
										? 'mode and project default details'
										: 'provider setup options'
								}
								title={
									props.onDefault
										? 'mode and project default'
										: 'provider setup'
								}
								aria-expanded={optionsOpen}
								aria-controls={optionsId}
								onClick={() => setOptionsOpen(open => !open)}
							>
								<Icon name="more" size={16} />
							</button>
						)}
					</div>
					<div className="composer-control-group composer-send-actions">
						{stashes.length > 0 && (
							<div className="composer-stash" ref={stashSlot}>
								<Dropdown
									className="composer-pill composer-stash-menu"
									placement="up"
									align="end"
									aria-label="stashed drafts"
									value=""
									placeholder={stashCountLabel(stashes.length)}
									options={stashes.map(stash => ({
										value: stash.id,
										label: stash.preview,
									}))}
									open={stashMenuOpen}
									onOpenChange={props.onStashMenuOpenChange}
									onEscape={() => {
										if (stashOpenedFromInput.current) input.current?.focus();
									}}
									disabled={props.followUpPending === true}
									onChange={id => props.onRestoreStash?.(id)}
								/>
							</div>
						)}
						{needsProvider ? (
							<Button
								disabled={!!props.controlReason}
								onClick={event =>
									openSetup(
										projectControls?.projectId ?? null,
										event.currentTarget,
									)
								}
							>
								+ Add provider
							</Button>
						) : modelPicker ? (
							<>
								{provider && (
									<ProviderPicker
										key={'provider-' + props.historyScope}
										control={provider}
										compact={!!model}
										label={`provider for ${modelTarget}`}
										noteId={noteId}
										disabled={!!modelReason}
										requested={requested && !model}
										onClose={() => setPickerRequest(null)}
										onChange={value => props.onConfig('provider', value)}
									/>
								)}
								{model && (
									<ModelPicker
										key={'model-' + props.historyScope}
										model={model}
										provider={provider}
										effort={effort}
										label={`model for ${modelTarget}`}
										noteId={noteId}
										disabled={!!modelReason}
										scope={modelScopeCopy}
										requested={requested}
										onClose={() => setPickerRequest(null)}
										onConfig={props.onConfig}
										onSetup={
											projectControls && (provider || canAddProviderInOptions)
												? () => openSetup(projectControls.projectId)
												: undefined
										}
									/>
								)}
							</>
						) : (
							<>
								<Button
									ref={modelButton}
									className="composer-model-request"
									disabled={
										!!props.controlReason ||
										preparing ||
										(requested && waitingForModels)
									}
									popoverTarget={
										props.onPrepareModels ? undefined : modelHelpId
									}
									onClick={async () => {
										if (!props.onPrepareModels || preparing) return;
										setPreparing(true);
										try {
											await props.onPrepareModels();
											if (
												document.activeElement === document.body ||
												document.activeElement === modelButton.current
											)
												setPickerRequest({scope: props.historyScope});
										} finally {
											setPreparing(false);
										}
									}}
									title={
										props.onPrepareModels
											? 'Choose model'
											: (modelReason ?? undefined)
									}
									aria-label={
										props.sideChat
											? 'Choose model'
											: `model and provider for ${modelTarget}`
									}
									aria-describedby={noteId}
								>
									<Icon name="model" size={17} />
									{preparing || (requested && waitingForModels)
										? 'Loading…'
										: 'Model'}
									<Icon name="collapse" size={13} />
								</Button>
								<div
									ref={modelHelp}
									id={modelHelpId}
									popover="auto"
									className="dropdown-list composer-model-help"
									role="status"
								>
									<strong>Model selection</strong>
									<p>
										{props.terminalProviderSetup
											? 'Nanocoder returned no models.'
											: modelReason}
									</p>
									{props.terminalProviderSetup && (
										<p>
											Run <code>nanocoder</code> in a terminal and enter{' '}
											<code>/settings providers</code> to configure a provider.
										</p>
									)}
									{canAddProviderInOptions && projectControls && (
										<Button
											onClick={() => {
												modelHelp.current?.hidePopover();
												openSetup(projectControls.projectId);
											}}
										>
											Add provider
										</Button>
									)}
								</div>
							</>
						)}
						{context && (
							<span
								className="composer-pill composer-context"
								role="progressbar"
								aria-label="reported context use"
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={percentage}
								aria-valuetext={contextDescription}
								title={contextDescription}
							>
								Context {percentage}%
							</span>
						)}
						<div className="composer-turn-actions">
							{voice.buttons}
							{props.running && !props.waitingForDecision && (
								<Button
									className="composer-cancel"
									aria-label={cancelLabel}
									title={cancelLabel}
									disabled={props.stopping}
									onClick={props.onCancel}
								>
									<Square size={14} fill="currentColor" aria-hidden="true" />
								</Button>
							)}
							{(!props.sideChat || !props.running || props.onQueueFollowUp) && (
								<Button
									className="composer-send"
									type="submit"
									aria-label={
										props.running
											? queueLabel
											: props.sideChat
												? 'Send side chat'
												: 'send'
									}
									title={
										!props.running
											? 'Send message'
											: props.followUp
												? 'Replace the follow-up for the next turn'
												: 'Queue for the next turn'
									}
									data-state={
										props.running
											? 'queue'
											: props.editable
												? 'ready'
												: 'unavailable'
									}
									disabled={!(canSend || canQueue)}
									aria-describedby={descriptionId}
								>
									{!props.running ? (
										<Icon name="send" size={18} />
									) : props.followUp ? (
										<Replace size={17} aria-hidden="true" />
									) : (
										<ListPlus size={18} aria-hidden="true" />
									)}
								</Button>
							)}
						</div>
					</div>
				</div>
				<p id={helpId} className="sr-only composer-help">
					<span>
						{keyHint(
							draftOnly
								? '⇧↵ newline'
								: props.running
									? '↵ queue · ⇧↵ newline'
									: '↵ send · ⇧↵ newline',
						)}
					</span>
					{props.commands.length > 0 && <span>/ advertised commands</span>}
				</p>
			</form>
			{props.emptyThread && props.scope && (
				<div className="composer-scope-row">
					<div className="composer-scope-actions">
						<Dropdown
							className="composer-scope-select"
							placement="up"
							aria-label="Workspace for this thread"
							prefix={
								<Icon name={props.standalone ? 'thread' : 'folder'} size={14} />
							}
							value={props.scope.value}
							disabled={props.scope.disabled}
							options={props.scope.options}
							onChange={props.scope.onChange}
						/>
						{props.scope.onAddFolder && (
							<button
								type="button"
								className="composer-scope-folder"
								disabled={props.scope.addFolderReason !== undefined}
								title={props.scope.addFolderReason}
								onClick={props.scope.onAddFolder}
							>
								<Icon name="folderOpen" size={16} />
								<span>Open a project folder</span>
							</button>
						)}
					</div>
					{providerHintInScopeRow && (
						<p className="composer-scope-hint">{hint}</p>
					)}
				</div>
			)}
			{!props.sideChat && !props.emptyThread && !props.waitingForDecision && (
				<div className="composer-thread-meta">
					<span title={props.standalone ? 'Standalone' : props.projectName}>
						<Icon name={props.standalone ? 'thread' : 'folderOpen'} size={14} />
						{props.standalone ? 'Standalone' : props.projectName}
					</span>
					{props.editable && !blockedReason && (
						<span aria-hidden="true">
							{keyHint(
								props.running
									? '↵ Queue follow-up · ⇧↵ New line'
									: '↵ Send · ⇧↵ New line',
							)}
						</span>
					)}
				</div>
			)}
			<div className="composer-options">
				<p className="sr-only">
					<span id={noteId}>{note}</span>
				</p>
				{props.modePending && (
					<p className="sr-only">{props.mode} · pending first message.</p>
				)}
				{hasOptions && (
					<div id={optionsId} className="gate-actions" hidden={!optionsOpen}>
						{canAddProviderInOptions && projectControls && (
							<Button
								onClick={event =>
									openSetup(projectControls.projectId, event.currentTarget)
								}
							>
								+ Add provider
							</Button>
						)}
						{props.onDefault && (
							<>
								<Button
									disabled={!!defaultReason}
									aria-describedby={defaultHintId}
									onClick={() => {
										if (!defaultReason && props.mode !== 'yolo')
											props.onDefault?.(props.mode);
									}}
								>
									use as this project's default
								</Button>
								<p id={defaultHintId} className="gate-hint">
									project default: {props.defaultMode}
									{defaultReason ? ` · ${defaultReason}` : ''}
								</p>
							</>
						)}
					</div>
				)}
			</div>
		</>
	);
}

// Reads the draft itself, so typing re-renders the composer alone and not the
// app that holds it.
export function ConnectedComposer({
	subscribeDraft,
	getDraft,
	...props
}: Omit<ComposerProps, 'draft'> & {
	subscribeDraft(listener: () => void): () => void;
	getDraft(): string;
}) {
	const draft = React.useSyncExternalStore(subscribeDraft, getDraft, getDraft);
	return <Composer {...props} draft={draft} />;
}
