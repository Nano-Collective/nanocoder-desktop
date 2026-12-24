import * as React from 'react';
import type {RuntimeSetup} from '@/renderer/runtime-setup';
import {Button, Card, Loading, LoadingMark} from '@/renderer/ui';
import type {IpcResult, SupervisorState} from '@/shared/ipc';

interface RecoveryProps {
	state: SupervisorState | null;
	turnFailure?: string | null;
	standalone?: boolean;
	standaloneRoot?: string | null;
	onRetry(projectId: string): Promise<IpcResult<SupervisorState>>;
	onDiagnostics(): void;
	diagnosticsBusy: boolean;
	diagnosticsMessage: string;
	onNew?(): void;
	newPending?: boolean;
	// While the runtime is missing, its setup step replaces retrying.
	setup?: RuntimeSetup | null;
	onSetup?(): void;
	onChooseFolder?(): void;
	folderPending?: boolean;
}

const FAILED_STATUSES = ['failed', 'untrusted', 'unsupported'];
const SETTLED_STATUSES = ['ready', 'starting', 'stopping', 'untrusted'];

const TRUST_REFUSAL_DIRECTORY =
	/\bDirectory\s+.+?\s+(is not trusted|changed since you trusted it|needs re-approval after the upgrade)\b/g;

// Keep the app-owned standalone folder path out of visible notices (DEC-62).
export function sanitiseStandaloneReason(
	message: string,
	standalone: boolean,
	hiddenRoot?: string | null,
): string {
	if (!standalone) return message;
	let next = message.replace(
		TRUST_REFUSAL_DIRECTORY,
		'The standalone workspace $1',
	);
	if (hiddenRoot)
		next = next.replaceAll(hiddenRoot, 'the standalone workspace');
	return next;
}

// Only a project that never resolved a runtime is blocked on installing one.
function needsRuntimeSetup(
	state: SupervisorState,
	setup: RuntimeSetup | null,
): setup is RuntimeSetup & {steps: 'source' | 'packaged'} {
	return (
		setup?.steps != null &&
		state.runtime === null &&
		!SETTLED_STATUSES.includes(state.status)
	);
}

export function blockedSendReason(
	state: SupervisorState | null,
	setup: RuntimeSetup | null,
	canReconnect: boolean,
): string {
	if (state?.status === 'untrusted')
		return 'review folder trust before sending';
	if (state && FAILED_STATUSES.includes(state.status))
		return needsRuntimeSetup(state, setup)
			? `${setup.label} before sending`
			: 'retry this thread before sending';
	return canReconnect
		? 'Nanocoder is disconnected.'
		: 'Connecting to Nanocoder…';
}

function TurnStopped({reason}: {reason: string}) {
	return (
		<>
			<p className="nc-failure-title">
				<span aria-hidden="true">✕ </span>
				{reason}
			</p>
			<p>your thread and unsent draft are still here.</p>
		</>
	);
}

export function TurnFailureNotice({reason}: {reason: string}) {
	return (
		<Card role="alert" className="nc-recovery nc-failure-notice">
			<TurnStopped reason={reason} />
		</Card>
	);
}

function SetupNeeded({
	setup,
	failed,
	turnFailure,
	onSetup,
}: {
	setup: RuntimeSetup;
	failed: boolean;
	turnFailure: string | null;
	onSetup?(): void;
}) {
	return (
		<Card className="nc-recovery" aria-label="Nanocoder setup">
			{failed && turnFailure ? (
				<div role="alert" className="nc-turn-stopped">
					<TurnStopped reason={turnFailure} />
				</div>
			) : (
				<p role="status">
					<span aria-hidden="true">○</span> Nanocoder is not set up
				</p>
			)}
			<p>{setup.reason}</p>
			<div className="nc-recovery-actions">
				<Button onClick={onSetup}>{setup.label}</Button>
			</div>
		</Card>
	);
}

// Declining Nanocoder's trust prompt is the user's choice, not a failure.
function NotTrusted({
	state,
	standalone,
	reason,
	busy,
	folderPending,
	turnFailure,
	onRetry,
	onChooseFolder,
}: {
	state: SupervisorState;
	standalone: boolean;
	reason: string | null;
	busy: boolean;
	folderPending: boolean;
	turnFailure: string | null;
	onRetry(): void;
	onChooseFolder?(): void;
}) {
	return (
		<Card className="nc-recovery" aria-label="project trust">
			{turnFailure ? (
				<div role="alert" className="nc-turn-stopped">
					<TurnStopped reason={turnFailure} />
				</div>
			) : (
				<p role="status">
					<span aria-hidden="true">○</span>{' '}
					{standalone
						? 'standalone workspace not trusted'
						: 'folder not trusted'}
				</p>
			)}
			{reason && reason !== turnFailure && <p role="status">{reason}</p>}
			<div className="nc-recovery-actions">
				{state.retry !== false && (
					<Button onClick={onRetry} disabled={busy}>
						review trust again
					</Button>
				)}
				{onChooseFolder && (
					<Button onClick={onChooseFolder} disabled={busy || folderPending}>
						{standalone ? 'open a project folder' : 'choose another folder'}
					</Button>
				)}
			</div>
		</Card>
	);
}

function ProcessRecovery({
	state,
	standalone,
	reason,
	busy,
	newPending,
	folderPending,
	turnFailure,
	setup,
	onRetry,
	onDiagnostics,
	onNew,
	onSetup,
	onChooseFolder,
}: {
	state: SupervisorState;
	standalone: boolean;
	reason: string | null;
	busy: boolean;
	newPending: boolean;
	folderPending: boolean;
	turnFailure: string | null;
	setup: RuntimeSetup | null;
	onRetry(): void;
	onDiagnostics(): void;
	onNew?(): void;
	onSetup?(): void;
	onChooseFolder?(): void;
}) {
	const failed = FAILED_STATUSES.includes(state.status);
	if (state.status === 'starting')
		return <Loading className="nc-starting">Starting Nanocoder…</Loading>;
	const preparing = state.status === 'stopping';
	if (state.status === 'untrusted')
		return (
			<NotTrusted
				state={state}
				standalone={standalone}
				reason={reason}
				busy={busy}
				folderPending={folderPending}
				turnFailure={turnFailure}
				onRetry={onRetry}
				onChooseFolder={onChooseFolder}
			/>
		);
	if (needsRuntimeSetup(state, setup))
		return (
			<SetupNeeded
				setup={setup}
				failed={failed}
				turnFailure={turnFailure}
				onSetup={onSetup}
			/>
		);
	return (
		<Card
			className={`nc-recovery${state.status === 'ready' ? ' nc-recovery--ready' : ''}${failed ? ' nc-failure-notice' : ''}`}
			aria-label="Nanocoder recovery"
		>
			{failed && turnFailure ? (
				<div role="alert" className="nc-turn-stopped">
					<TurnStopped reason={turnFailure} />
				</div>
			) : (
				<p role="status" className={failed ? 'nc-failure-title' : undefined}>
					{preparing ? (
						<LoadingMark />
					) : (
						<span aria-hidden="true">{failed ? '✕' : '○'}</span>
					)}{' '}
					{state.status === 'ready'
						? 'Nanocoder is ready'
						: preparing
							? `${state.status} Nanocoder`
							: state.status === 'failed' && state.exit
								? 'Nanocoder exited unexpectedly'
								: 'Nanocoder is not ready'}
				</p>
			)}
			{reason && reason !== turnFailure && <p role="status">{reason}</p>}
			{state.exit && (
				<p>
					{state.exit.signal
						? `signal ${state.exit.signal}`
						: `exit code ${state.exit.code ?? 'unknown'}`}
				</p>
			)}
			{state.restart.nextAttemptAt && (
				<p>
					automatic recovery {state.restart.attempt} of {state.restart.limit} is
					scheduled
				</p>
			)}
			{state.status === 'failed' &&
				state.restart.limit > 0 &&
				state.restart.attempt >= state.restart.limit &&
				!state.restart.nextAttemptAt && (
					<p>automatic recovery stopped after {state.restart.limit} attempts</p>
				)}
			{failed && onNew && newPending && (
				<p role="status">waiting for the thread request or native dialog</p>
			)}
			<div className="nc-recovery-actions">
				{state.status !== 'ready' && state.retry !== false && (
					<Button onClick={onRetry} disabled={busy || preparing}>
						retry Nanocoder
					</Button>
				)}
				<Button onClick={onDiagnostics} disabled={busy}>
					review diagnostics
				</Button>
				{failed && onNew && (
					<Button onClick={onNew} disabled={busy || newPending}>
						start a new thread
					</Button>
				)}
			</div>
		</Card>
	);
}

export function RecoveryTools({
	state,
	turnFailure = null,
	standalone = false,
	standaloneRoot = null,
	onRetry,
	onDiagnostics,
	diagnosticsBusy,
	diagnosticsMessage,
	onNew,
	newPending = false,
	setup = null,
	onSetup,
	onChooseFolder,
	folderPending = false,
}: RecoveryProps) {
	const [busy, setBusy] = React.useState(false);
	const [message, setMessage] = React.useState('');
	const generation = React.useRef(0);
	const projectId = state?.projectId;
	const selectedProject = React.useRef<string | undefined>(undefined);
	React.useEffect(() => {
		if (selectedProject.current === projectId) return;
		selectedProject.current = projectId;
		generation.current++;
		setMessage('');
		setBusy(false);
	}, [projectId]);
	const safeTurnFailure =
		turnFailure === null
			? null
			: sanitiseStandaloneReason(turnFailure, standalone, standaloneRoot);
	const safeReason =
		state?.reason == null
			? null
			: sanitiseStandaloneReason(state.reason, standalone, standaloneRoot);
	const processFailed =
		state !== null && FAILED_STATUSES.includes(state.status);
	const notice =
		safeTurnFailure && !processFailed ? (
			<TurnFailureNotice reason={safeTurnFailure} />
		) : null;
	if (!state) return notice;

	const retry = async () => {
		if (busy) return;
		const selected = generation.current;
		setBusy(true);
		setMessage('');
		try {
			const result = await onRetry(state.projectId);
			if (selected === generation.current && !result.ok)
				setMessage(
					sanitiseStandaloneReason(
						result.error.message,
						standalone,
						standaloneRoot,
					),
				);
		} catch {
			if (selected === generation.current)
				setMessage('the request could not finish');
		} finally {
			if (selected === generation.current) setBusy(false);
		}
	};
	const shown = message || diagnosticsMessage;
	return (
		<>
			{notice}
			<ProcessRecovery
				state={state}
				standalone={standalone}
				reason={safeReason}
				busy={busy || diagnosticsBusy}
				newPending={newPending}
				folderPending={folderPending}
				turnFailure={safeTurnFailure}
				setup={setup}
				onRetry={() => {
					void retry();
				}}
				onDiagnostics={onDiagnostics}
				onNew={onNew}
				onSetup={onSetup}
				onChooseFolder={onChooseFolder}
			/>
			{shown && <p role="status">{shown}</p>}
		</>
	);
}
