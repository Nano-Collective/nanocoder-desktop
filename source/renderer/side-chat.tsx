import * as React from 'react';
import {ApprovalRequests} from '@/renderer/approval-requests';
import {isPicture} from '@/renderer/attachment-previews';
import {
	type AttachmentStore,
	addAttachment,
	chips,
	clearSentAttachments,
	imageLimitReached,
	MAX_ATTACHMENTS,
	type PendingAttachment,
	promptAttachments,
	removeAttachment,
	replaceImage,
} from '@/renderer/attachments';
import {focusedInAnotherChat} from '@/renderer/chat-focus';
import {type Citation, citationText} from '@/renderer/citations';
import {Composer} from '@/renderer/composer';
import {ConversationStream} from '@/renderer/conversation-stream';
import type {CopyText} from '@/renderer/copy-button';
import type {EditorGuard} from '@/renderer/editor-tab';
import {FileSearch} from '@/renderer/file-search';
import {ImageMarkup, type ImageSource} from '@/renderer/image-markup';
import type {ScheduleScope} from '@/renderer/scheduled-tasks';
import {followWorkDisclosure} from '@/renderer/transcript-follow';
import {useProjectControls} from '@/renderer/use-project-controls';
import {useStartModels} from '@/renderer/use-start-models';
import {reportDraftPresence, useThreads} from '@/renderer/use-threads';
import {CONFIG_UNCERTAINTY_REASON} from '@/shared/control-reasons';
import type {DefaultMode, NanocoderMode} from '@/shared/ipc';
export interface ChatSettings {
	sideCitation?: {tab: string; citation: Citation};
	scheduleScope?: ScheduleScope;
	projectName: string;
	registerSideChat(threadId: string): () => void;
	onDefault(mode: DefaultMode): void;
	defaultMode: DefaultMode;
	locked: boolean;
	start: boolean;
}
export function SideChat({
	standalone,
	settings,
	parentId,
	onBranch,
	projectId,
	tabId,
	label,
	guards,
	active,
	onCopy,
}: {
	standalone?: boolean;
	settings: ChatSettings;
	projectId: string;
	parentId: string | null;
	onBranch(child: string, parent: string): void;
	tabId?: string;
	label?: string;
	guards?: Map<string, EditorGuard>;
	active: boolean;
	onCopy: CopyText;
}) {
	const parent = React.useRef(parentId);
	const controls = useThreads(projectId, false, true);
	const {
		workspace,
		conversation: {turn},
	} = controls;
	const transcript = React.useSyncExternalStore(
		controls.subscribeTranscript,
		controls.getTranscript,
	);
	const initial =
		settings.sideCitation && settings.sideCitation.tab === tabId
			? settings.sideCitation.citation
			: undefined;
	const [draft, setDraft] = React.useState(() =>
		initial ? citationText(initial) : '',
	);
	const waitingForDecision = transcript.permissions.length > 0;
	const [showDraft, setShowDraft] = React.useState(false);
	if (showDraft && !waitingForDecision) setShowDraft(false);
	const [sending, setSending] = React.useState(false);
	const [error, setError] = React.useState('');
	const input = React.useRef<HTMLTextAreaElement>(null);
	const hasDraft = draft !== '';
	React.useLayoutEffect(() => {
		if (!hasDraft) return;
		reportDraftPresence(input, true);
		return () => reportDraftPresence(input, false);
	}, [hasDraft]);
	const stream = React.useRef<HTMLDivElement>(null);
	const following = React.useRef(true);
	const id = workspace.activeThreadId;
	const {registerSideChat} = settings;
	React.useEffect(() => {
		if (id) return registerSideChat(id);
	}, [id, registerSideChat]);
	const thread = workspace.threads.find(item => item.id === id);
	const running =
		sending ||
		thread?.runState === 'running' ||
		thread?.runState === 'waiting-approval';
	const stopping = !!id && workspace.cancellingThreadIds.includes(id);
	const [preparing, setPreparing] = React.useState(false);
	const draftKey = React.useId();
	const start = useStartModels(
		projectId,
		id,
		settings.start && !thread?.nanocoderSessionId,
		draftKey,
	);
	const live = useProjectControls(
		id ? projectId : null,
		settings.locked || running || stopping ? 'Controls are busy' : null,
		!settings.locked,
		id ?? undefined,
	);
	const offers = start.controls ?? live.controls;
	const configUncertain =
		live.controls?.modelGate.reason === CONFIG_UNCERTAINTY_REASON;

	const locked =
		running ||
		stopping ||
		!!workspace.replay?.[id ?? ''] ||
		workspace.loading ||
		workspace.pending ||
		preparing ||
		settings.locked ||
		live.pending ||
		start.loading;
	const [attachments, setAttachments] = React.useState<AttachmentStore>({});
	const attached = attachments[draftKey] ?? [];
	const hasUnsent = React.useRef(false);
	hasUnsent.current = draft !== '' || attached.length > 0;
	React.useEffect(() => {
		if (!guards || !tabId) return;
		const confirm = () =>
			!hasUnsent.current ||
			window.confirm(
				`${label ?? 'Side chat'} has an unsent message. Discard it?`,
			);
		guards.set(tabId, {close: confirm, confirm});
		return () => {
			guards.delete(tabId);
		};
	}, [guards, tabId, label]);
	const [picture, setPicture] = React.useState<ImageSource | null>(null);
	const [picking, setPicking] = React.useState(false);
	const search = React.useRef<HTMLInputElement>(null);
	React.useLayoutEffect(() => {
		if (picking) search.current?.focus();
	}, [picking]);
	const finish = () => {
		setPicking(false);
		setPicture(null);
		input.current?.focus();
	};
	const attach = (item: PendingAttachment) => {
		if (isPicture(item) && imageLimitReached(attached)) {
			setError('Attach up to four images per message.');
			return false;
		}
		setError('');
		setAttachments(store => addAttachment(store, draftKey, item));
	};
	const ensureChild = async () => {
		if (id) return id;
		const child = await controls.create();
		if (child && parent.current) onBranch(child, parent.current);
		return child;
	};
	const configure = async (mode?: NanocoderMode) => {
		if (locked) return;
		setPreparing(true);
		setError('');
		try {
			const child = await ensureChild();
			if (!child || !input.current) return;
			if (mode) {
				await controls.setMode(child, mode);
				return;
			}
			const result = await window.desktop.openThread({
				projectId,
				threadId: child,
				prepareModels: true,
			});
			if (!result.ok) setError(result.error.message);
			else await live.reload();
		} finally {
			setPreparing(false);
		}
	};
	const cancel = async () => {
		if (id) await controls.cancel(id);
	};
	const send = async () => {
		if (!draft.trim() || locked || configUncertain || picking || picture)
			return;
		following.current = true;
		setSending(true);
		setError('');
		try {
			const child = await ensureChild();
			if (!child) {
				setError('Could not start the chat.');
				return;
			}
			if (!input.current) return;

			const sent = attached;
			setDraft(current => (current === draft ? '' : current));
			const result = await controls
				.send(
					sent.length ? promptAttachments(sent) : undefined,
					draft,
					undefined,
					start.controls ? start.startFor(draftKey) : undefined,
				)
				.catch(() => null);
			if (result?.ok && !result.value.preDispatch) {
				start.forget(draftKey);
				if (sent.length)
					setAttachments(store => clearSentAttachments(store, draftKey, sent));
			} else {
				setDraft(current => current || draft);
				if (!result?.ok)
					setError(result?.error.message ?? 'Could not send the message.');
			}
		} finally {
			setSending(false);
		}
	};
	React.useEffect(() => {
		if (active && !waitingForDecision && !focusedInAnotherChat(input.current))
			input.current?.focus();
	}, [active, waitingForDecision]);
	React.useLayoutEffect(() => {
		const node = stream.current;
		if (!active || !node) return;
		const follow = () => {
			if (following.current) node.scrollTop = node.scrollHeight;
		};
		follow();
		const observer = new ResizeObserver(follow);
		observer.observe(node);
		if (node.firstElementChild) observer.observe(node.firstElementChild);
		return () => observer.disconnect();
	}, [active]);
	return (
		<div className="side-chat">
			<div
				className="side-chat-stream"
				ref={stream}
				onClickCapture={event => {
					followWorkDisclosure(event.target, event.currentTarget, atBottom => {
						following.current = atBottom;
					});
				}}
				onScroll={({currentTarget: node}) => {
					if (active)
						following.current =
							node.scrollHeight - node.clientHeight - node.scrollTop <= 2;
				}}
			>
				<ConversationStream
					lastActivityAt={thread?.lastActivityAt}
					transcript={transcript}
					running={running}
					onCopy={onCopy}
					onStopTurn={cancel}
					stopping={stopping}
					stopReason={!running && turn?.ok ? turn.value.stopReason : undefined}
					outcome={
						thread?.runState === 'interrupted'
							? 'cancelled'
							: thread?.runState === 'failed'
								? 'failed'
								: undefined
					}
				/>
			</div>
			{active && thread && (
				<ApprovalRequests
					scheduleScope={settings.scheduleScope}
					requests={transcript.permissions}
					mode={thread.mode}
					busy={running}
					fallbackFocus={input}
					showDraft={showDraft}
					onToggleDraft={() => setShowDraft(value => !value)}
					stopping={stopping}
					onCancel={() => void cancel()}
					onAnswer={(requestId, optionId) =>
						controls.answer(thread.id, requestId, optionId)
					}
				/>
			)}
			{!standalone && active && picking && (
				<div className="side-file-search">
					<FileSearch
						projectId={projectId}
						inputRef={search}
						onBlur={() => setPicking(false)}
						onEscape={finish}
						onSelect={path => {
							attach({kind: 'file', path});
							finish();
						}}
					>
						{null}
					</FileSearch>
				</div>
			)}
			{active && picture && (
				<ImageMarkup
					source={picture}
					projectId={projectId}
					onCancel={finish}
					onConfirm={(item, original) => {
						if (!original) attach(item);
						else
							setAttachments(store =>
								replaceImage(store, draftKey, original, item),
							);
						finish();
					}}
				/>
			)}
			<Composer
				citations={{initial}}
				standalone={standalone}
				sideChat
				waitingForDecision={waitingForDecision}
				active={active}
				inputRef={input}
				historyScope={draftKey}
				error={error || workspace.error || start.error || live.error}
				draft={draft}
				onDraft={setDraft}
				editable={!workspace.loading}
				sendReason={
					configUncertain
						? CONFIG_UNCERTAINTY_REASON
						: !running && locked
							? 'Waiting for Nanocoder…'
							: null
				}
				mode={thread?.mode ?? settings.defaultMode}
				modePending={preparing}
				defaultMode={settings.defaultMode}
				onDefault={standalone ? undefined : settings.onDefault}
				projectName={settings.projectName}
				projectId={projectId}
				onMode={mode => void configure(mode)}
				controlReason={locked ? 'Controls are busy' : null}
				projectControls={offers ?? null}
				onConfig={(key, value) =>
					void (start.controls ? start : live).setConfig(key, value)
				}
				onProviderAdded={start.reload}
				modelsLoading={live.loading || start.loading}
				onPrepareModels={
					locked || thread?.nanocoderSessionId ? undefined : () => configure()
				}
				commands={transcript.commands ?? []}
				context={transcript.context}
				running={running}
				stopping={stopping}
				onSend={() => void send()}
				onCancel={() => void cancel()}
				attachments={sending ? undefined : chips(attached)}
				onRemoveAttachment={key =>
					setAttachments(store => removeAttachment(store, draftKey, key))
				}
				onOpenFiles={standalone ? undefined : () => setPicking(true)}
				filesDisabledReason={
					sending
						? 'Sending message'
						: attached.length >= MAX_ATTACHMENTS
							? 'Attachment limit reached'
							: undefined
				}
				onEditImage={sending ? undefined : setPicture}
				onAttachFile={
					standalone || sending
						? undefined
						: path => attach({kind: 'file', path})
				}
				onPicture={sending ? undefined : attach}
			/>
		</div>
	);
}
