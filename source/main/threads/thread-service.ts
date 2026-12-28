import {randomUUID} from 'node:crypto';
import type {
	ComposerStateService,
	FollowUpReservation,
} from '@/main/composer/composer-state';
import type {ResolvedAttachments} from '@/main/files/attachments';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {ThreadService} from '@/main/ipc/workspace-services';
import {untilAborted} from '@/main/nanocoder/abort';
import {
	isPreDispatchFailure,
	type NanocoderConnection,
	NanocoderFailure,
} from '@/main/nanocoder/acp-client';
import {type SupervisorClock, systemClock} from '@/main/nanocoder/clock';
import {redact} from '@/main/nanocoder/stderr-ring';
import type {
	ProjectActivity,
	ProjectSupervisor,
} from '@/main/nanocoder/supervisor';
import {canonicalPath} from '@/main/paths';
import type {DesktopStore} from '@/main/store/contracts';
import {usageSelection} from '@/main/store/usage-history';
import {
	nanocoderSessionIdSchema,
	threadTitlePatch,
	validate,
} from '@/main/store/validation';
import {
	createProjectOperations,
	type ProjectOperationLease,
} from '@/main/threads/project-operations';
import {retentionWarningsFromStore} from '@/main/threads/retention';
import {
	type DiscoveredSessionProof,
	sessionDiscovery,
} from '@/main/threads/session-discovery';
import {createThreadMetadata} from '@/main/threads/thread-metadata';
import {
	createResumeCoordinator,
	startingMode,
} from '@/main/threads/thread-resume';
import {createTurnRecorder} from '@/main/threads/thread-turn-recorder';
import type {
	DiscoveredSession,
	IpcResult,
	NanocoderMode,
	ProjectEvent,
	ProjectInfo,
	PromptAttachment,
	SessionInfo,
	StartSelection,
	ThreadInfo,
	ThreadRequest,
	ThreadUndoOffer,
	TurnResult,
} from '@/shared/ipc';
import {REPLAY_FAILURE_REASON} from '@/shared/thread-replay';

export interface OwnedSessionContext {
	lease: ProjectOperationLease;
	thread: ThreadInfo;
	connection: NanocoderConnection;
	session: SessionInfo;
	source: 'new' | 'resume';
	requestedMode: NanocoderMode;
}

// A title is stored and listed, so it is redacted, stripped of control, zero-width and
// bidi characters, and cut on a character boundary rather than inside a surrogate pair.
// The zero-width and bidi characters go first, so one hidden inside a secret cannot stop
// it from being recognised. The first prompt gives 80 characters. A title Nanocoder sends
// keeps its own 500.
const SESSION_TITLE_LIMIT = 500;
const titleFrom = (text: string, limit = 80): string =>
	Array.from(
		redact(
			text.replace(/[\u200b\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, ''),
		)
			.replace(/[\s\p{Cc}]+/gu, ' ')
			.trim(),
	)
		.slice(0, limit)
		.join('');

// `open` is an explicit same-thread open or retry; `restore` is automatic recovery.
export type ThreadPrepareReason = 'open' | 'restore' | 'prompt';

interface ThreadOptions {
	store: DesktopStore;
	promptRecallKey?: Uint8Array;
	supervisor: Pick<
		ProjectSupervisor,
		| 'ensureProcess'
		| 'getState'
		| 'hasPendingWork'
		| 'getConnection'
		| 'getCapabilityGates'
		| 'prompt'
		| 'cancel'
		| 'cancelPreparation'
		| 'answerPermission'
		| 'subscribe'
		| 'subscribeTitles'
		| 'publishThread'
		| 'publishThreadRemoved'
		| 'stop'
	>;
	now?(): Date;
	clock?: Pick<SupervisorClock, 'now'>;
	undoClock?: SupervisorClock;
	onEvent?(event: ProjectEvent): void;
	onUndoOffered?(offer: ThreadUndoOffer): void;
	composer?: ComposerStateService;
	onSessionPrepared?(context: OwnedSessionContext): void | Promise<void>;
	onThreadSelected?(projectId: string, threadId: string): void;
	beforeFirstPrompt?(context: OwnedSessionContext): void | Promise<void>;
	resolveLiveMode?(
		projectId: string,
		threadId: string,
		sessionId: string | null,
		connection: NanocoderConnection | undefined,
	): NanocoderMode | undefined;
	validateBeforePrepare?(
		lease: ProjectOperationLease,
		thread: ThreadInfo,
		reason: ThreadPrepareReason,
	): void;
	confirmDeleteHistory?(snapshot: {
		project: ProjectInfo;
		thread: ThreadInfo;
	}): Promise<boolean>;
	// Turns validated attachments into prompt content for this turn only (CHAT-16).
	resolveAttachments?(
		project: ProjectInfo,
		attachments: PromptAttachment[],
	): Promise<ResolvedAttachments>;
}

type AsyncThreadService = {
	[K in keyof ThreadService]: (
		...args: Parameters<ThreadService[K]>
	) => Promise<Awaited<ReturnType<ThreadService[K]>>>;
};
type ThreadRuntimeService = AsyncThreadService & {
	ensureModelProcess(request: ThreadRequest): Promise<void>;
	getControlConnection(
		projectId: string,
		threadId?: string,
	): NanocoderConnection | undefined;
	readonly projectOperations: ReturnType<typeof createProjectOperations>;
	runProjectOperation: ReturnType<
		typeof createProjectOperations
	>['runProjectOperation'];
	settlePins(): Promise<void>;
	dispose(): void;
	attachProject(projectId: string): void;
	threadOffline(threadId: string): void;
	activity(projectId: string, threadId?: string): ProjectActivity;
	activeTurnId(projectId: string, threadId: string): string | null;
	isProjectBusy(projectId: string, excludeThreadId: string): boolean;
	restore(
		project: ProjectInfo,
		connection: NanocoderConnection,
		signal: AbortSignal,
		threadId?: string,
	): Promise<void>;
	detach(projects: Iterable<ProjectInfo>): Promise<void>;
};

class PreparationCancelled extends IpcFailure {
	constructor() {
		super('AGENT_UNAVAILABLE', 'The thread preparation was cancelled');
	}
}

interface Preparation {
	threadId: string;
	abort: AbortController;
	turnStarted: boolean;
	cancelled: boolean;
	settled: Promise<void>;
	settle: () => void;
}

const newPreparation = (
	threadId: string,
	abort: AbortController,
): Preparation => {
	let settle = () => {};
	const settled = new Promise<void>(resolve => {
		settle = resolve;
	});
	return {
		threadId,
		abort,
		turnStarted: false,
		cancelled: false,
		settled,
		settle,
	};
};

interface DiscoverySnapshot {
	connection: NanocoderConnection;
	canonicalRoot: string;
	sessionCwd: string;
	signal: AbortSignal;
	candidates: Map<string, DiscoveredSessionProof>;
}

export function createThreadService(
	options: ThreadOptions,
): ThreadRuntimeService {
	const undoClock = options.undoClock ?? systemClock;
	const connectionBinding = (projectId: string, threadId?: string) => {
		const recovery = threadId ? resume.recovery(threadId) : undefined;
		if (recovery?.signal.aborted) return undefined;
		if (
			recovery &&
			options.supervisor.getState(projectId, threadId).status === 'starting'
		)
			return recovery.connection;
		try {
			return options.supervisor.getConnection(projectId, threadId);
		} catch {
			return undefined;
		}
	};
	const projectOperations = createProjectOperations({
		getProject: projectId => options.store.projects.get(projectId),
		getThread: (projectId, threadId) =>
			options.store.threads.get(projectId, threadId),
		getConnection: connectionBinding,
	});
	const recorder = createTurnRecorder({
		now: () => options.now?.().getTime() ?? Date.now(),
		store: options.store,
		operations: projectOperations,
		promptRecallKey: options.promptRecallKey,
		onEvent: event => options.onEvent?.(event),
	});
	const pinning = new Set<Promise<void>>();
	const composerTurns = new Map<string, {projectId: string; token: string}>();
	const modelDrafts = new Map<string, string>();
	const preparationAborts = new Map<string, Preparation>();
	const attached = new Set<string>();
	const lastActivity = new Map<string, number>();
	const operations = new Map<string, Set<Promise<unknown>>>();
	const discoveries = new Map<string, DiscoverySnapshot>();
	let attachment = new AbortController();
	let disposed = false;
	const finishPreparation = (
		thread: ThreadInfo,
		abort: AbortController,
		scope: AbortSignal,
	) => {
		if (!scope.aborted && preparationAborts.get(thread.id)?.abort === abort) {
			preparationAborts.delete(thread.id);
			recorder.clearPermissions(thread.id);
		}
	};
	const trackOperation = <T>(projectId: string, task: Promise<T>) => {
		const tasks = operations.get(projectId) ?? new Set<Promise<unknown>>();
		tasks.add(task);
		operations.set(projectId, tasks);
		const finished = () => {
			tasks.delete(task);
			if (!tasks.size && operations.get(projectId) === tasks)
				operations.delete(projectId);
		};
		void task.then(finished, finished);
		return task;
	};
	const operation = <T>(
		projectId: string,
		work: (signal: AbortSignal) => Promise<T>,
	): Promise<T> => {
		const {signal} = attachment;
		const task = Promise.resolve().then(() => {
			signal.throwIfAborted();
			return work(signal);
		});
		return trackOperation(projectId, task);
	};
	const runProjectOperation: ThreadRuntimeService['runProjectOperation'] = (
		projectId,
		kind,
		work,
		scope = {},
	) => {
		const signal = scope.signal
			? AbortSignal.any([attachment.signal, scope.signal])
			: attachment.signal;
		const task = projectOperations.runProjectOperation(
			projectId,
			kind,
			async lease => {
				const replay = scope.threadId
					? resume.replay(scope.threadId)
					: undefined;
				if (
					(kind === 'mode' || kind === 'config') &&
					replay &&
					replay.phase !== 'complete'
				)
					throw new IpcFailure('UNAVAILABLE', REPLAY_FAILURE_REASON);
				return work(lease);
			},
			{...scope, signal},
		);
		return trackOperation(projectId, task);
	};
	const runMetadataOperation: typeof projectOperations.runMetadataOperation = (
		projectId,
		kind,
		work,
		scope = {},
	) =>
		trackOperation(
			projectId,
			projectOperations.runMetadataOperation(projectId, kind, work, {
				...scope,
				signal: scope.signal
					? AbortSignal.any([attachment.signal, scope.signal])
					: attachment.signal,
			}),
		);
	const runConfirmationOperation: typeof projectOperations.runConfirmationOperation =
		(projectId, kind, work, scope = {}) =>
			trackOperation(
				projectId,
				projectOperations.runConfirmationOperation(projectId, kind, work, {
					...scope,
					signal: scope.signal
						? AbortSignal.any([attachment.signal, scope.signal])
						: attachment.signal,
				}),
			);
	const now = () => (options.now?.() ?? new Date()).toISOString();
	const presentThread = (thread: ThreadInfo) => {
		const connection = connectionBinding(thread.projectId, thread.id);
		const acknowledged = resume.acknowledgedSession(thread, connection);
		const mode = options.resolveLiveMode
			? options.resolveLiveMode(
					thread.projectId,
					thread.id,
					thread.nanocoderSessionId,
					connection,
				)
			: acknowledged?.id === thread.nanocoderSessionId
				? acknowledged.mode
				: undefined;
		const composer = options.composer?.get({
			projectId: thread.projectId,
			threadId: thread.id,
		});
		return {
			...thread,
			...(mode && {mode}),
			...((composer?.followUp || composer?.stashes.length) && {
				hasUnsentWork: true,
			}),
		};
	};
	const publishThread = (thread: ThreadInfo) => {
		const replay = resume.replayOf(thread);
		if (
			replay?.threadId === thread.id &&
			replay.phase === 'begin' &&
			thread.runState === 'ready'
		)
			return thread;
		options.supervisor.publishThread(presentThread(thread));
		return thread;
	};
	const saveThread = (thread: ThreadInfo) => {
		options.store.threads.save(thread);
		return publishThread(thread);
	};
	const getProject = (projectId: string) => {
		if (disposed)
			throw new IpcFailure('AGENT_UNAVAILABLE', 'The thread service stopped');
		const project = options.store.projects.get(projectId);
		if (!project) throw new IpcFailure('NOT_FOUND', 'Project not found');
		return project;
	};
	const currentDiscovery = (
		projectId: string,
		discovery: DiscoverySnapshot,
	): boolean => {
		if (
			disposed ||
			discovery.signal.aborted ||
			discovery.signal !== attachment.signal ||
			discoveries.get(projectId) !== discovery
		)
			return false;
		try {
			const project = getProject(projectId);
			return (
				project.canonicalRoot === discovery.canonicalRoot &&
				project.sessionCwd === discovery.sessionCwd &&
				project.sessionCwd === project.canonicalRoot &&
				discovery.connection.agent.root === project.canonicalRoot &&
				options.supervisor.getState(projectId).status === 'ready' &&
				options.supervisor.getConnection(projectId) === discovery.connection &&
				options.supervisor.getCapabilityGates(projectId).features.list.enabled
			);
		} catch {
			return false;
		}
	};
	const attachProject = (projectId: string) => {
		getProject(projectId);
		attached.add(projectId);
		lastActivity.set(projectId, (options.clock ?? systemClock).now());
	};
	const unavailable = async (): Promise<never> => {
		throw new IpcFailure('UNAVAILABLE', 'This feature is not available yet');
	};
	const getThread = ({projectId, threadId}: ThreadRequest) => {
		getProject(projectId);
		const thread = options.store.threads.get(projectId, threadId);
		if (!thread) throw new IpcFailure('NOT_FOUND', 'Thread not found');
		return thread;
	};
	const updateThread = (
		expected: ThreadInfo,
		changes: (
			current: ThreadInfo,
		) => Partial<
			Pick<
				ThreadInfo,
				| 'nanocoderSessionId'
				| 'title'
				| 'mode'
				| 'runState'
				| 'viewOnlyReason'
				| 'lastActivityAt'
			>
		>,
	) => {
		const owner = getProject(expected.projectId);
		const current = getThread({
			projectId: expected.projectId,
			threadId: expected.id,
		});
		if (
			current.nanocoderSessionId !== expected.nanocoderSessionId ||
			current.sessionCwd !== expected.sessionCwd ||
			owner.canonicalRoot !== expected.sessionCwd ||
			owner.sessionCwd !== expected.sessionCwd
		)
			throw new IpcFailure('DENIED', 'The thread session changed');
		return saveThread({...current, ...changes(current)});
	};
	const snapshot = (request: ThreadRequest) => {
		const thread = presentThread(getThread(request));
		const replay = resume.replayOf(thread);
		const log = recorder.log(request.threadId);
		return {
			thread,
			...(log ?? {sequence: 0, events: []}),
			replaying: replay ? replay.phase !== 'complete' : false,
			...(replay && {replayEpoch: replay.epoch}),
			...(!log &&
				!replay &&
				thread.nanocoderSessionId !== null && {historyUnloaded: true as const}),
		};
	};
	const threadForSession = (projectId: string, sessionId: string) => {
		const id = nanocoderSessionIdSchema.safeParse(sessionId);
		const found = id.success && options.store.threads.getBySessionId(id.data);
		return found && found.projectId === projectId
			? options.store.threads.get(projectId, found.id)
			: undefined;
	};
	const unsubscribe = options.supervisor.subscribe(event => {
		if (event.type === 'supervisor') {
			const discovery = discoveries.get(event.projectId);
			if (discovery && !currentDiscovery(event.projectId, discovery))
				discoveries.delete(event.projectId);
			return;
		}
		if (event.type !== 'turn') return;
		const thread = threadForSession(event.projectId, event.threadId);
		if (!thread) return;
		const live = recorder.turn(thread.id);
		if (!live || live.failure) return;
		try {
			projectOperations.assertCurrent(live.lease);
		} catch {
			return;
		}
		if (
			(preparationAborts.has(thread.id) &&
				options.supervisor.getState(event.projectId, thread.id)
					.activeThreadId !== thread.nanocoderSessionId) ||
			resume.isResuming(thread)
		)
			return;
		const permissions = recorder.trackPermissions(thread.id, event.events);
		if (permissions.changed) {
			const runState = permissions.waiting ? 'waiting-approval' : 'running';
			if (thread.runState !== runState)
				saveThread({...thread, runState, lastActivityAt: now()});
		}
		try {
			recorder.append(thread, event.events);
		} catch (error) {
			live.failure = requestFailure(error);
			live.complete = false;
			const cancelled = projectOperations.runCancellationStep(live.lease, () =>
				options.supervisor.cancel(thread.projectId, live.scope.sessionId),
			);
			void trackOperation(thread.projectId, cancelled).catch(() => undefined);
		}
	});
	const unsubscribeTitles = options.supervisor.subscribeTitles(change => {
		const thread = threadForSession(change.projectId, change.sessionId);
		const title = titleFrom(change.title, SESSION_TITLE_LIMIT);
		if (
			thread &&
			change.threadId === thread.id &&
			title &&
			thread.title !== title &&
			options.store.threads.getTitleManuallySet(thread.projectId, thread.id) ===
				false
		)
			publishThread(
				options.store.threads.setTitle({
					projectId: thread.projectId,
					threadId: thread.id,
					title,
					manuallySet: false,
				}),
			);
	});
	const validateProject = async (thread: ThreadInfo) => {
		const project = getProject(thread.projectId);
		if (!project.trusted)
			throw new IpcFailure(
				'DENIED',
				'Trust this project before sending a prompt',
			);
		try {
			if (
				(await canonicalPath(project.canonicalRoot)) !==
					project.canonicalRoot ||
				project.sessionCwd !== project.canonicalRoot ||
				thread.sessionCwd !== project.sessionCwd
			)
				throw new Error();
		} catch {
			throw new IpcFailure(
				'DENIED',
				project.scope === 'standalone'
					? 'This thread ran in an earlier standalone folder; start a new standalone thread'
					: 'The project root changed; locate and trust the folder again',
			);
		}
		return project;
	};
	const requestFailure = (error: unknown): IpcFailure => {
		if (error instanceof IpcFailure) return error;
		if (error instanceof NanocoderFailure)
			return new IpcFailure(error.code, error.message);
		return new IpcFailure(
			'AGENT_UNAVAILABLE',
			'The thread request could not finish',
		);
	};
	const failure = (error: unknown): never => {
		throw requestFailure(error);
	};
	const hasReadyOffers = (
		connection: NanocoderConnection,
		sessionId: string,
	) => {
		if (!('getSessionOffers' in connection)) return true;
		const getter = connection.getSessionOffers;
		return (
			typeof getter === 'function' &&
			getter.call(connection, sessionId) !== undefined
		);
	};
	const sessionReady = (
		thread: ThreadInfo,
		connection: NanocoderConnection,
	) => {
		const sessionId = thread.nanocoderSessionId;
		if (!sessionId || !hasReadyOffers(connection, sessionId)) return false;
		return (
			!options.resolveLiveMode ||
			options.resolveLiveMode(
				thread.projectId,
				thread.id,
				sessionId,
				connection,
			) !== undefined
		);
	};
	const sessionContext = (
		lease: ProjectOperationLease,
		thread: ThreadInfo,
		connection: NanocoderConnection,
		session: SessionInfo,
		source: OwnedSessionContext['source'],
		requestedMode: NanocoderMode,
	): OwnedSessionContext => ({
		lease,
		thread: structuredClone(
			getThread({projectId: thread.projectId, threadId: thread.id}),
		),
		connection,
		session: structuredClone(session),
		source,
		requestedMode,
	});
	// Nanocoder keeps a pinned session out of its retention. This runs after the turn or the resume has
	// finished, outside its lease, and a failure leaves the thread marked unpinned (CHAT-23).
	const keepSession = (
		thread: ThreadInfo,
		connection: () => NanocoderConnection,
		sessionId: string,
		source: 'resume' | 'prompt',
	): Promise<void> => {
		const attempt = async () => {
			if (
				disposed ||
				options.store.threads.getSessionPinned(thread.projectId, thread.id) !==
					false ||
				!options.supervisor.getCapabilityGates(thread.projectId, thread.id)
					.features.pinSession.enabled
			)
				return;
			await connection().pinSession(sessionId, true);
			if (disposed) return;
			const current = options.store.threads.get(thread.projectId, thread.id);
			if (current?.nanocoderSessionId === sessionId) {
				options.store.threads.setSessionPinned(
					thread.projectId,
					thread.id,
					true,
				);
				// Sending already refreshed lastActivityAt. A resume can still have an idle warning.
				if (source === 'resume') publishThread(current);
			}
		};
		const done = attempt().catch(() => {});
		pinning.add(done);
		void done.finally(() => pinning.delete(done));
		return done;
	};
	// The limits Nanocoder reports feed the early warning and the view-only notice (DEC-45).
	const rememberRetention = (connection: NanocoderConnection) => {
		const reported = connection.agent?.capabilities?.retention;
		if (!reported) return;
		const known = options.store.retention.get();
		if (
			known?.days === reported.days &&
			known.maxSessions === reported.maxSessions
		)
			return;
		try {
			options.store.retention.set(reported);
		} catch {}
	};
	const handoffSession = async (
		lease: ProjectOperationLease,
		thread: ThreadInfo,
		connection: NanocoderConnection,
		session: SessionInfo,
		source: OwnedSessionContext['source'],
		requestedMode: NanocoderMode,
	) => {
		projectOperations.bindConnection(lease, connection);
		if (!hasReadyOffers(connection, session.id))
			throw new IpcFailure('AGENT_UNAVAILABLE', 'The session is not ready');
		rememberRetention(connection);
		if (options.onSessionPrepared)
			await projectOperations.runOwnedStep(lease, async () => {
				await options.onSessionPrepared?.(
					sessionContext(
						lease,
						thread,
						connection,
						session,
						source,
						requestedMode,
					),
				);
			});
		resume.prepare(thread.id, session, source);
		if (source === 'resume')
			void keepSession(thread, () => connection, session.id, 'resume');
	};
	const startSession = async (
		lease: ProjectOperationLease,
		thread: ThreadInfo,
		project: ProjectInfo,
		connection: NanocoderConnection,
		signal: AbortSignal,
		selection?: StartSelection,
	) => {
		projectOperations.assertCurrent(lease);
		const session = await connection.newSession(
			startingMode(thread, project),
			selection,
		);
		signal.throwIfAborted();
		try {
			const sessionId = validate(nanocoderSessionIdSchema, session.id);
			thread = updateThread(thread, () => ({
				nanocoderSessionId: sessionId,
				mode: session.mode,
			}));
			projectOperations.bindSession(lease, sessionId);
			return {thread, session};
		} catch (error) {
			await options.supervisor
				.stop(project.id, thread.id)
				.catch(() => undefined);
			if (error instanceof IpcFailure) throw error;
			throw new IpcFailure('INTERNAL', 'The session id could not be stored');
		}
	};
	const resume = createResumeCoordinator({
		store: options.store,
		operations: projectOperations,
		supervisor: options.supervisor,
		recorder,
		getProject,
		getThread,
		updateThread,
		saveThread,
		validateProject,
		handoff: handoffSession,
		attachProject,
		isAttached: projectId => attached.has(projectId),
		isDisposed: () => disposed,
		activeLease: projectOperations.activeLease,
		runProjectOperation,
		validateBeforePrepare: (lease, thread, reason) =>
			options.validateBeforePrepare?.(lease, thread, reason),
	});
	const metadata = createThreadMetadata({
		store: options.store,
		supervisor: options.supervisor,
		operations: projectOperations,
		runMetadataOperation,
		recorder,
		resume,
		undoClock,
		getThread,
		saveThread,
		presentThread,
		publishThread,
		attachProject,
		isPreparing: thread => preparationAborts.has(thread.id),
		onThreadRemoved: threadId => {
			composerTurns.delete(threadId);
			modelDrafts.delete(threadId);
		},
		onUndoOffered: offer => options.onUndoOffered?.(offer),
		onThreadSelected: (projectId, threadId) =>
			options.onThreadSelected?.(projectId, threadId),
	});
	return {
		ensureModelProcess: request =>
			operation(request.projectId, async signal => {
				const owner = await validateProject(getThread(request));
				signal.throwIfAborted();
				await options.supervisor.ensureProcess(owner, request.threadId);
				signal.throwIfAborted();
				await validateProject(getThread(request));
			}),
		getControlConnection: (projectId, threadId) => {
			if (disposed) return undefined;
			const active = projectOperations.activeLease(projectId, threadId);
			if (threadId && resume.replay(threadId)?.phase === 'failed')
				return undefined;
			if (active) {
				try {
					projectOperations.assertCurrent(active.lease);
				} catch {
					return undefined;
				}
			}
			return connectionBinding(projectId, threadId);
		},
		projectOperations,
		runProjectOperation,
		attachProject,
		threadOffline: resume.forgetPrepared,
		activity: (projectId, threadId) => ({
			runningTurn:
				options.supervisor.getState(projectId, threadId).activeThreadId !==
				null,
			openSessions:
				attached.has(projectId) &&
				(!threadId ||
					options.store.getUiState().activeThreadId === threadId ||
					modelDrafts.get(threadId) === projectId)
					? 1
					: 0,
			preparing: projectOperations.isBusy(projectId, threadId),
			lastActivityAt:
				threadId && attached.has(projectId)
					? 0
					: (lastActivity.get(projectId) ?? 0),
		}),
		activeTurnId: (projectId: string, threadId: string) => {
			const turn = composerTurns.get(threadId);
			return turn?.projectId === projectId ? turn.token : null;
		},
		isProjectBusy: (projectId, excludeThreadId) => {
			if (!excludeThreadId)
				return (
					projectOperations.isBusy(projectId) &&
					projectOperations.activeLease(projectId)?.lease.kind !== 'git-write'
				);
			const owner = projectOperations.activeLease(projectId, excludeThreadId);
			return (
				projectOperations.isBusy(projectId, excludeThreadId) &&
				owner?.lease.kind !== 'prompt'
			);
		},
		restore: resume.restore,
		detach: async projects => {
			discoveries.clear();
			const tasks = [...operations.values()].flatMap(values => [...values]);
			const ids = new Set(operations.keys());
			const candidates = new Set([
				...attached,
				...[...projects].map(project => project.id),
			]);
			attachment.abort(
				new IpcFailure('AGENT_UNAVAILABLE', 'The app renderer detached'),
			);
			attachment = new AbortController();
			for (const projectId of candidates) {
				lastActivity.set(projectId, (options.clock ?? systemClock).now());
				if (options.supervisor.hasPendingWork(projectId)) ids.add(projectId);
			}
			attached.clear();
			preparationAborts.clear();
			metadata.detached();
			resume.detaching();
			recorder.detaching();
			const stopped = [...ids].map(id => {
				const stop = Promise.resolve().then(() => options.supervisor.stop(id));
				projectOperations.invalidate(id, stop);
				return stop;
			});
			await Promise.allSettled([...stopped, ...tasks]);
			composerTurns.clear();
			recorder.detached();
			resume.detached();
		},
		settlePins: async () => {
			await Promise.all([...pinning]);
		},
		dispose: () => {
			disposed = true;
			metadata.dispose();
			discoveries.clear();
			projectOperations.dispose();
			attachment.abort(
				new IpcFailure('AGENT_UNAVAILABLE', 'The thread service stopped'),
			);
			unsubscribe();
			unsubscribeTitles();
			composerTurns.clear();
			recorder.dispose();
			resume.dispose();
			const discarded = new Set<string>();
			for (const [id, projectId] of modelDrafts) {
				const row = options.store.threads.get(projectId, id);
				if (
					row?.runState !== 'new' ||
					row.title !== 'new thread' ||
					row.archiveState !== 'active' ||
					options.store.threads.getTitleManuallySet(projectId, id) !== false
				)
					continue;
				options.store.threads.remove(projectId, id);
				discarded.add(id);
			}
			modelDrafts.clear();
			if (discarded.size) {
				const ui = options.store.getUiState();
				options.store.updateUiState({
					activeThreadId:
						ui.activeThreadId && discarded.has(ui.activeThreadId)
							? null
							: ui.activeThreadId,
					openThreadIds: ui.openThreadIds.filter(id => !discarded.has(id)),
				});
			}
		},
		getRetentionWarnings: async () =>
			retentionWarningsFromStore(options.store, options.now?.() ?? new Date()),
		listThreads: async ({projectId, archiveState}) => {
			getProject(projectId);
			return options.store.threads
				.list(projectId, archiveState)
				.map(presentThread);
		},
		createThread: async ({
			projectId,
			reuseDraftId,
			backgroundRoot,
			sideChat,
		}) => {
			const project = getProject(projectId);
			if (sideChat && (reuseDraftId || backgroundRoot !== undefined))
				throw new IpcFailure('VALIDATION', 'A side chat needs a fresh thread');
			// Standalone threads follow the default mode chosen in settings (DEC-62).
			const startMode =
				project.scope === 'standalone'
					? options.store.getSettings().defaultMode
					: project.defaultMode;
			if (
				backgroundRoot !== undefined &&
				(project.scope !== 'project' ||
					reuseDraftId ||
					!project.trusted ||
					project.canonicalRoot !== backgroundRoot ||
					project.sessionCwd !== backgroundRoot)
			) {
				throw new IpcFailure(
					'DENIED',
					'Review the project folder before scheduling a new task.',
				);
			}
			const untouched = (row: ThreadInfo | undefined) =>
				row?.runState === 'new' &&
				row.archiveState === 'active' &&
				row.nanocoderSessionId === null &&
				row.sessionCwd === project.sessionCwd &&
				row.mode === startMode &&
				row.title === 'new thread' &&
				!preparationAborts.has(row.id) &&
				!composerTurns.has(row.id) &&
				options.resolveLiveMode?.(
					projectId,
					row.id,
					null,
					connectionBinding(projectId, row.id),
				) === undefined &&
				options.store.threads.getTitleManuallySet(projectId, row.id) === false;
			// Only the renderer knows which threads hold an unsent draft, so it names the one to reuse.
			const reusable = reuseDraftId
				? options.store.threads.get(projectId, reuseDraftId)
				: undefined;
			if (
				reusable &&
				untouched(reusable) &&
				!options.composer?.get({projectId, threadId: reusable.id}).stashes
					.length
			) {
				if (options.store.getUiState().activeThreadId !== reusable.id)
					metadata.select({projectId, threadId: reusable.id});
				return presentThread(saveThread({...reusable, lastActivityAt: now()}));
			}
			const thread: ThreadInfo = {
				id: randomUUID(),
				projectId,
				nanocoderSessionId: null,
				title: 'new thread',
				archiveState: 'active',
				runState: 'new',
				lastActivityAt: now(),
				sessionCwd: project.sessionCwd,
				mode: backgroundRoot === undefined ? startMode : 'normal',
				viewOnlyReason: null,
			};
			saveThread(thread);
			if (!sideChat && backgroundRoot === undefined)
				metadata.select({projectId, threadId: thread.id});
			return presentThread(thread);
		},
		openThread: request =>
			operation(request.projectId, async scope => {
				const abort = new AbortController();
				const signal = AbortSignal.any([scope, abort.signal]);
				const thread = getThread(request);
				if (!request.prepareModels) metadata.select(request);
				if (!thread.nanocoderSessionId && !request.prepareModels)
					return structuredClone(snapshot(request));
				try {
					const project = await validateProject(thread);
					signal.throwIfAborted();
					const state = options.supervisor.getState(project.id, thread.id);
					if (
						state.status === 'ready' &&
						resume.isPrepared(
							thread,
							options.supervisor.getConnection(project.id, thread.id),
						) &&
						sessionReady(
							thread,
							options.supervisor.getConnection(project.id, thread.id),
						)
					)
						return structuredClone(snapshot(request));
					if (
						projectOperations.isBusy(project.id, thread.id) ||
						state.activeThreadId !== null
					)
						return structuredClone(snapshot(request));
					await runProjectOperation(
						project.id,
						'resume',
						async lease => {
							const ownedSignal = AbortSignal.any([signal, lease.signal]);
							options.validateBeforePrepare?.(
								lease,
								structuredClone(getThread(request)),
								'open',
							);
							preparationAborts.set(
								thread.id,
								newPreparation(thread.id, abort),
							);
							await options.supervisor.ensureProcess(project, thread.id);
							ownedSignal.throwIfAborted();
							await validateProject(getThread(request));
							ownedSignal.throwIfAborted();
							if (!thread.nanocoderSessionId) {
								const connection = options.supervisor.getConnection(
									project.id,
									thread.id,
								);
								const current = getThread(request);
								if (
									current.nanocoderSessionId ||
									current.runState === 'view-only' ||
									current.archiveState === 'archived'
								)
									throw new IpcFailure(
										'DENIED',
										'This thread cannot start a session',
									);
								const prepared = await startSession(
									lease,
									current,
									project,
									connection,
									ownedSignal,
								);
								modelDrafts.set(current.id, project.id);
								await handoffSession(
									lease,
									prepared.thread,
									connection,
									prepared.session,
									'new',
									thread.mode,
								);
								resume.remember(getThread(request), connection);
								return;
							}
							await resume.resume(
								getThread(request),
								options.supervisor.getConnection(project.id, thread.id),
								project,
								ownedSignal,
								lease,
								thread.mode,
							);
						},
						{...request, signal},
					);
				} catch (error) {
					if (signal.aborted) return failure(signal.reason);
					if (request.prepareModels) return failure(error);
					if (
						error instanceof IpcFailure &&
						['DENIED', 'BUSY', 'VALIDATION'].includes(error.code)
					)
						return failure(error);
					resume.markResumeFailure(request, error);
				} finally {
					finishPreparation(thread, abort, scope);
				}
				return structuredClone(snapshot(request));
			}),
		getThreadSnapshot: async request => structuredClone(snapshot(request)),
		renameThread: async request => {
			const patch = validate(threadTitlePatch, {
				...request,
				manuallySet: true,
			});
			const initial = getThread(request);
			if (initial.nanocoderSessionId === null)
				return metadata.renameUnsaved(request, patch);
			return runProjectOperation(
				request.projectId,
				'rename-thread',
				async lease => {
					const thread = getThread(request);
					metadata.assertMutable(thread);
					const sessionId = thread.nanocoderSessionId;
					if (!sessionId)
						throw new IpcFailure('DENIED', 'The thread session changed');
					const project = getProject(thread.projectId);
					const unchanged = () => {
						const current = getThread(request);
						const owner = getProject(thread.projectId);
						if (
							current.nanocoderSessionId !== sessionId ||
							current.sessionCwd !== thread.sessionCwd ||
							owner.canonicalRoot !== project.canonicalRoot ||
							owner.sessionCwd !== project.sessionCwd
						)
							throw new IpcFailure('DENIED', 'The thread session changed');
						return current;
					};
					return metadata.mutating(thread.id, async () => {
						try {
							const owner = await projectOperations.runOwnedStep(lease, () =>
								validateProject(unchanged()),
							);
							await projectOperations.runOwnedStep(lease, () =>
								options.supervisor.ensureProcess(owner, thread.id),
							);
							await projectOperations.runOwnedStep(lease, () =>
								validateProject(unchanged()),
							);
							const gate = options.supervisor.getCapabilityGates(
								owner.id,
								thread.id,
							).features.rename;
							if (!gate.enabled)
								throw new IpcFailure('UNSUPPORTED', gate.reason);
							const connection = options.supervisor.getConnection(
								owner.id,
								thread.id,
							);
							projectOperations.bindConnection(lease, connection);
							const title = await projectOperations.runOwnedStep(lease, () =>
								connection.renameSession(sessionId, patch.title),
							);
							await projectOperations.runOwnedStep(lease, () =>
								validateProject(unchanged()),
							);
							return metadata.renameMetadata({...patch, title});
						} catch (error) {
							return failure(error);
						}
					});
				},
				{threadId: request.threadId},
			);
		},
		archiveThread: metadata.archive,
		removeThread: metadata.remove,
		undoThreadChange: metadata.undo,
		deleteThreadHistory: request =>
			runConfirmationOperation(
				request.projectId,
				'delete-history',
				async pendingLease => {
					const thread = getThread(request);
					metadata.assertMutable(thread);
					const project = getProject(thread.projectId);
					const sessionId = thread.nanocoderSessionId;
					if (!sessionId)
						throw new IpcFailure(
							'UNSUPPORTED',
							'This thread has no Nanocoder history; remove its desktop row instead',
						);
					const unchanged = () => {
						const current = getThread(request);
						const owner = getProject(thread.projectId);
						if (
							current.nanocoderSessionId !== sessionId ||
							current.sessionCwd !== thread.sessionCwd ||
							current.title !== thread.title ||
							owner.canonicalRoot !== project.canonicalRoot ||
							owner.sessionCwd !== project.sessionCwd
						)
							throw new IpcFailure(
								'DENIED',
								'The thread changed; confirm its history deletion again',
							);
						return current;
					};
					return metadata.mutating(thread.id, async () => {
						try {
							const confirmed = await projectOperations.runConfirmationStep(
								pendingLease,
								() =>
									Promise.resolve(
										options.confirmDeleteHistory?.(
											structuredClone({project, thread}),
										),
									),
							);
							if (confirmed !== true) return {status: 'cancelled' as const};
							unchanged();
							const lease = projectOperations.confirmExecution(pendingLease);
							const owner = await projectOperations.runOwnedStep(lease, () =>
								validateProject(unchanged()),
							);
							await projectOperations.runOwnedStep(lease, () =>
								options.supervisor.ensureProcess(owner, thread.id),
							);
							await projectOperations.runOwnedStep(lease, () =>
								validateProject(unchanged()),
							);
							const gate = options.supervisor.getCapabilityGates(
								owner.id,
								thread.id,
							).features.delete;
							if (!gate.enabled)
								throw new IpcFailure('UNSUPPORTED', gate.reason);
							const connection = options.supervisor.getConnection(
								owner.id,
								thread.id,
							);
							projectOperations.bindConnection(lease, connection);
							await projectOperations.runOwnedStep(lease, () =>
								connection.deleteSession(sessionId),
							);
							unchanged();
							metadata.removeMetadata(request, lease);
							return {status: 'deleted' as const};
						} catch (error) {
							return failure(error);
						}
					});
				},
				{threadId: request.threadId},
			),
		promptThread: async request => {
			let dispatched = false;
			const scope = attachment.signal;
			const requestedMode = getThread(request).mode;
			let completed: TurnResult | undefined;
			return runProjectOperation(
				request.projectId,
				'prompt',
				async lease => {
					const abort = new AbortController();
					const signal = AbortSignal.any([scope, abort.signal, lease.signal]);
					let thread = getThread(request);
					if (resume.replaying(thread))
						throw new IpcFailure('UNAVAILABLE', REPLAY_FAILURE_REASON);
					metadata.assertMutable(thread);
					options.validateBeforePrepare?.(
						lease,
						structuredClone(thread),
						'prompt',
					);
					if (thread.runState === 'view-only')
						throw new IpcFailure(
							'UNAVAILABLE',
							thread.viewOnlyReason ?? 'This thread cannot accept prompts',
						);
					if (thread.archiveState === 'archived')
						throw new IpcFailure(
							'DENIED',
							'Unarchive this thread before sending a prompt',
						);
					if (
						preparationAborts.has(thread.id) ||
						options.supervisor.getState(thread.projectId, thread.id)
							.activeThreadId !== null
					)
						throw new IpcFailure(
							'BUSY',
							'Nanocoder is already working on a turn',
							true,
						);
					if (request.start?.requireConfirmation && thread.nanocoderSessionId)
						throw new IpcFailure(
							'DENIED',
							'Model routing requires a new thread',
						);
					if (request.followUpClaim && request.attachments?.length)
						throw new IpcFailure(
							'VALIDATION',
							'A queued follow-up cannot include attachments',
						);
					if (
						request.followUpClaim &&
						!options.composer?.canConsumeClaim(
							request.projectId,
							request.threadId,
							request.followUpClaim,
							request.text,
						)
					)
						throw new IpcFailure(
							'NOT_FOUND',
							'No queued follow-up is ready to send',
						);
					const composerTurnToken = randomUUID();
					let turnOutcomeNotified = false;
					let followUpReservation: FollowUpReservation | null = null;
					composerTurns.set(thread.id, {
						projectId: thread.projectId,
						token: composerTurnToken,
					});
					const preparation = newPreparation(thread.id, abort);
					preparationAborts.set(thread.id, preparation);
					let started = false;
					let created:
						| {connection: NanocoderConnection; sessionId: string}
						| undefined;
					const checkpoint = () => {
						signal.throwIfAborted();
						if (preparation.cancelled) throw new PreparationCancelled();
					};
					let userAppended = false;
					let wasPrompted = false;
					const owns = (
						current: ThreadInfo | undefined,
					): current is ThreadInfo => {
						const owner = options.store.projects.get(thread.projectId);
						return (
							current?.nanocoderSessionId === thread.nanocoderSessionId &&
							current?.sessionCwd === thread.sessionCwd &&
							owner?.canonicalRoot === thread.sessionCwd &&
							owner.sessionCwd === thread.sessionCwd
						);
					};
					try {
						let attached: ResolvedAttachments | undefined;
						if (request.attachments?.length) {
							if (!options.resolveAttachments)
								throw new IpcFailure(
									'UNSUPPORTED',
									'Attachments are not available',
								);
							attached = await untilAborted(
								options.resolveAttachments(
									getProject(thread.projectId),
									request.attachments,
								),
								signal,
							);
							checkpoint();
						}
						const project = await validateProject(thread);
						checkpoint();
						const state = await options.supervisor.ensureProcess(
							project,
							thread.id,
						);
						if (state.status === 'ready')
							projectOperations.bindConnection(
								lease,
								options.supervisor.getConnection(project.id, thread.id),
							);
						checkpoint();
						await validateProject(getThread(request));
						checkpoint();
						const connection = options.supervisor.getConnection(
							project.id,
							thread.id,
						);
						if (!thread.nanocoderSessionId) {
							const prepared = await startSession(
								lease,
								thread,
								project,
								connection,
								signal,
								request.start,
							);
							thread = prepared.thread;
							const session = prepared.session;
							created = {connection, sessionId: session.id};
							checkpoint();
							await handoffSession(
								lease,
								thread,
								connection,
								session,
								'new',
								requestedMode,
							);
							resume.remember(getThread(request), connection);
						} else if (
							!resume.isPrepared(thread, connection) ||
							!sessionReady(thread, connection)
						) {
							await resume.resume(
								thread,
								connection,
								project,
								signal,
								lease,
								requestedMode,
							);
							thread = getThread(request);
						}
						checkpoint();
						projectOperations.bindConnection(lease, connection);
						if (
							!resume.wasPrompted(thread.id, connection) &&
							options.beforeFirstPrompt
						) {
							const preparedSession = resume.preparedSession(thread.id);
							if (!preparedSession)
								throw new IpcFailure(
									'AGENT_UNAVAILABLE',
									'No prepared session is available',
								);
							await projectOperations.runOwnedStep(lease, async () => {
								await options.beforeFirstPrompt?.(
									sessionContext(
										lease,
										thread,
										connection,
										preparedSession.session,
										preparedSession.source,
										requestedMode,
									),
								);
							});
						}
						thread = getThread(request);
						await validateProject(getThread(request));
						checkpoint();
						if (
							options.supervisor.getConnection(project.id, thread.id) !==
							connection
						)
							throw new IpcFailure(
								'AGENT_UNAVAILABLE',
								'The project process changed before the prompt',
							);
						const sessionId = thread.nanocoderSessionId;
						if (!sessionId)
							throw new IpcFailure('AGENT_UNAVAILABLE', 'No session is ready');
						if (!sessionReady(thread, connection))
							throw new IpcFailure(
								'AGENT_UNAVAILABLE',
								'The session must be prepared again',
							);
						projectOperations.assertCurrent(lease);
						if (request.followUpClaim) {
							const reserved = options.composer?.reserveFollowUpClaim(
								request.projectId,
								request.threadId,
								request.followUpClaim,
								request.text,
								composerTurnToken,
							);
							if (!reserved)
								throw new IpcFailure(
									'NOT_FOUND',
									'No queued follow-up is ready to send',
								);
							followUpReservation = reserved.reservation;
						} else {
							options.composer?.onTurnStarted(
								request.projectId,
								request.threadId,
								composerTurnToken,
							);
						}
						// A closed or unconfigured session must refuse before recording a user row.
						connection.assertCanPrompt?.(sessionId);
						const selection = usageSelection(
							connection.getSessionOffers?.(sessionId)?.configOptions,
						);
						recorder.startTurn(
							thread,
							sessionId,
							lease,
							resume.preparedSession(thread.id)?.source === 'new',
							request.attachments?.length ? undefined : request.text,
							selection,
						);
						thread = updateThread(thread, current => ({
							title:
								current.title === 'new thread' &&
								!request.followUpClaim &&
								options.store.threads.getTitleManuallySet(
									current.projectId,
									current.id,
								) === false
									? titleFrom(request.text) || current.title
									: current.title,
							runState: 'running',
							lastActivityAt: now(),
						}));
						resume.remember(thread, connection);
						signal.throwIfAborted();
						preparation.turnStarted = true;
						started = true;
						wasPrompted = resume.wasPrompted(thread.id, connection);
						const sequenceBeforeUser = recorder.log(thread.id)?.sequence;
						try {
							recorder.append(thread, [
								{
									type: 'user',
									text: request.text,
									...(selection.provider || selection.model ? {selection} : {}),
									...(options.composer ? {composerTurnToken} : {}),
									...(attached?.summary.length
										? {attachmentSummary: attached.summary}
										: {}),
								},
							]);
						} finally {
							// The snapshot is updated before notifying observers, which can throw.
							userAppended =
								recorder.log(thread.id)?.sequence !== sequenceBeforeUser;
						}
						resume.markPrompted(thread.id, connection);
						modelDrafts.delete(request.threadId);
						dispatched = true;
						const result = await options.supervisor.prompt(
							project.id,
							sessionId,
							request.text,
							attached?.blocks,
							thread.id,
						);
						if (followUpReservation) {
							options.composer?.commitFollowUpReservation(followUpReservation);
							followUpReservation = null;
						}
						const live = recorder.turn(thread.id);
						if (live?.failure) throw live.failure;
						const current = getThread(request);
						if (!owns(current))
							throw new IpcFailure(
								'AGENT_UNAVAILABLE',
								'The thread session changed before the turn finished',
							);
						if (
							result.metadata &&
							!signal.aborted &&
							result.stopReason !== 'cancelled'
						) {
							if (live?.usage) live.usage.report = result.metadata.usage;
							recorder.append(current, [
								{type: 'metadata', metadata: result.metadata},
							]);
						}
						const liveOutcome = recorder.turn(thread.id)?.outcome;
						const finalRunState =
							liveOutcome === 'failed'
								? 'failed'
								: result.stopReason === 'cancelled' ||
										liveOutcome === 'cancelled'
									? 'interrupted'
									: 'ready';
						const endedNaturally =
							finalRunState === 'ready' &&
							result.stopReason === 'end_turn' &&
							!signal.aborted;
						if (endedNaturally)
							options.composer?.onTurnEndedNatural(
								request.projectId,
								request.threadId,
								composerTurnToken,
							);
						else
							options.composer?.onTurnInterrupted(
								request.projectId,
								request.threadId,
								composerTurnToken,
							);
						turnOutcomeNotified = true;
						if (!signal.aborted) {
							const terminal: IpcResult<TurnResult> = {
								ok: true,
								value: {stopReason: result.stopReason},
							};
							if (result.stopReason === 'cancelled')
								await projectOperations.runCancellationStep(lease, async () => {
									recorder.append(current, [], terminal, true, lease);
								});
							else recorder.append(current, [], terminal);
						}
						updateThread(current, () => ({
							runState: finalRunState,
							lastActivityAt: now(),
						}));
						if (liveOutcome !== 'failed')
							void keepSession(
								current,
								() => options.supervisor.getConnection(project.id, thread.id),
								sessionId,
								'prompt',
							);
						completed = {stopReason: result.stopReason};
						return {stopReason: result.stopReason};
					} catch (error) {
						const refusedBeforeWrite = isPreDispatchFailure(error);
						const preDispatch = !dispatched || refusedBeforeWrite;
						if (followUpReservation) {
							if (preDispatch)
								options.composer?.releaseFollowUpReservation(
									followUpReservation,
								);
							else
								options.composer?.commitFollowUpReservation(
									followUpReservation,
								);
							followUpReservation = null;
						}
						options.composer?.onTurnInterrupted(
							request.projectId,
							request.threadId,
							request.followUpClaim && !dispatched
								? undefined
								: composerTurnToken,
						);
						turnOutcomeNotified = true;
						if (!started && !scope.aborted && preparation.cancelled) {
							// An unused session may never be saved by Nanocoder, so the thread must not
							// keep its id. One that cannot be deleted stays with the thread (ACP-18).
							if (created) {
								const {connection, sessionId} = created;
								const deleted = await projectOperations.runCancellationStep(
									lease,
									() =>
										connection.deleteSession(sessionId).then(
											() => true,
											() => false,
										),
								);
								if (deleted) {
									thread = updateThread(thread, () => ({
										nanocoderSessionId: null,
									}));
									projectOperations.unbindSession(lease);
									resume.discardSession(thread);
								}
							}
							updateThread(thread, () => ({
								runState: 'interrupted',
								lastActivityAt: now(),
							}));
							completed = {stopReason: 'cancelled', preDispatch: true};
							return completed;
						}
						if (started && !disposed) {
							const current = options.store.threads.get(
								thread.projectId,
								thread.id,
							);
							if (owns(current)) {
								if (!signal.aborted) {
									if (preDispatch && userAppended) {
										if (!wasPrompted) resume.forgetPrompted(thread.id);
										recorder.rollbackUnstartedTurn(
											thread.id,
											lease,
											request.text,
										);
									}
									const safe = requestFailure(error);
									const terminal: IpcResult<TurnResult> = {
										ok: false,
										error: {
											code: safe.code,
											message: safe.message,
											retryable: safe.retryable,
											...(preDispatch && {preDispatch: true as const}),
										},
									};
									if (preDispatch) {
										recorder.append(current, [], terminal, false);
									} else {
										try {
											recorder.append(current, [], terminal);
										} catch {
											recorder.append(current, [], terminal, false);
										}
									}
								}
								// Detach stops the child, which can reject a still-pending prompt.
								const live = recorder.turn(thread.id);
								const interrupted =
									scope.aborted && !live?.failure && live?.outcome !== 'failed';
								updateThread(current, () => ({
									runState: interrupted ? 'interrupted' : 'failed',
									lastActivityAt: now(),
								}));
							}
						}
						if (preDispatch && (started || refusedBeforeWrite)) {
							const safe = requestFailure(error);
							throw new IpcFailure(
								safe.code,
								safe.message,
								safe.retryable,
								true,
							);
						}
						return failure(error);
					} finally {
						recorder.endTurn(thread.id, lease);
						if (composerTurns.get(thread.id)?.token === composerTurnToken)
							composerTurns.delete(thread.id);
						options.composer?.onTurnSettled(composerTurnToken);
						if (!turnOutcomeNotified)
							options.composer?.onTurnInterrupted(
								request.projectId,
								request.threadId,
								composerTurnToken,
							);
						finishPreparation(thread, abort, scope);
						preparation.settle();
					}
				},
				{threadId: request.threadId},
			).catch(error => {
				if (
					completed &&
					(completed.stopReason === 'cancelled' || scope.aborted)
				)
					return completed;
				if (!dispatched) {
					const safe = requestFailure(error);
					throw new IpcFailure(safe.code, safe.message, safe.retryable, true);
				}
				return failure(error);
			});
		},
		cancelThread: async request => {
			const thread = getThread(request);
			const owner = projectOperations.activeLease(thread.projectId, thread.id);
			if (owner?.threadId !== thread.id || owner.lease.kind !== 'prompt')
				return null;
			options.composer?.onTurnCancellationRequested(
				thread.projectId,
				thread.id,
				composerTurns.get(thread.id)?.token ?? null,
			);
			const sessionId = thread.nanocoderSessionId;
			const active = options.supervisor.getState(
				thread.projectId,
				thread.id,
			).activeThreadId;
			try {
				if (sessionId && active === sessionId) {
					await projectOperations.runCancellationStep(owner.lease, () =>
						options.supervisor.cancel(thread.projectId, sessionId),
					);
				} else if (active === null && preparationAborts.has(thread.id)) {
					const preparation = preparationAborts.get(thread.id);
					if (preparation?.threadId === thread.id && !preparation.turnStarted) {
						preparation.cancelled = true;
						await projectOperations.runCancellationStep(owner.lease, () =>
							options.supervisor.cancelPreparation(
								thread.projectId,
								preparation.settled,
								() => preparation.abort.abort(new PreparationCancelled()),
								thread.id,
							),
						);
					}
				}
			} catch (error) {
				return failure(error);
			}
			return null;
		},
		setThreadMode: unavailable,
		answerThreadPermission: async request => {
			const thread = getThread(request);
			if (resume.replaying(thread))
				throw new IpcFailure('DENIED', REPLAY_FAILURE_REASON);
			const active = projectOperations.activeLease(thread.projectId, thread.id);
			const sessionId = thread.nanocoderSessionId;
			const denied = () =>
				new IpcFailure(
					'DENIED',
					'This permission request is not waiting for this thread',
				);
			if (
				active?.threadId !== thread.id ||
				active.lease.kind !== 'prompt' ||
				!sessionId ||
				options.supervisor.getState(thread.projectId, thread.id)
					.activeThreadId !== sessionId
			)
				throw denied();
			return projectOperations.runOwnedStep(active.lease, async () => {
				const owner = await validateProject(thread);
				projectOperations.assertCurrent(active.lease);
				const current = getThread(request);
				const project = getProject(thread.projectId);
				if (
					projectOperations.activeLease(thread.projectId, thread.id)?.lease !==
						active.lease ||
					!project.trusted ||
					current.nanocoderSessionId !== sessionId ||
					current.sessionCwd !== thread.sessionCwd ||
					project.canonicalRoot !== owner.canonicalRoot ||
					project.sessionCwd !== owner.sessionCwd ||
					options.supervisor.getState(thread.projectId, thread.id)
						.activeThreadId !== sessionId ||
					!options.supervisor.answerPermission(
						thread.projectId,
						sessionId,
						request.requestId,
						'optionId' in request ? request.optionId : request.answers,
					)
				)
					throw denied();
				return null;
			});
		},
		discoverSessions: async ({projectId}) => {
			const project = getProject(projectId);
			if (project.scope !== 'project') return [];
			return operation(projectId, async signal => {
				discoveries.delete(projectId);
				let discovery: DiscoverySnapshot | undefined;
				try {
					if (
						project.sessionCwd !== project.canonicalRoot ||
						options.supervisor.getState(projectId).status !== 'ready' ||
						!options.supervisor.getCapabilityGates(projectId).features.list
							.enabled
					)
						return [];
					const connection = options.supervisor.getConnection(projectId);
					if (
						!connection.listSessions ||
						connection.agent.root !== project.canonicalRoot
					)
						return [];
					discovery = {
						connection,
						canonicalRoot: project.canonicalRoot,
						sessionCwd: project.sessionCwd,
						signal,
						candidates: new Map(),
					};
					discoveries.set(projectId, discovery);
					const response = await untilAborted(
						connection.listSessions(),
						signal,
					);
					const candidates = await untilAborted(
						sessionDiscovery(response, project.canonicalRoot),
						signal,
					);
					if (!currentDiscovery(projectId, discovery)) return [];
					const visible: DiscoveredSession[] = [];
					for (const candidate of candidates) {
						const owner = options.store.threads.getBySessionId(
							candidate.session.id,
						);
						if (owner && owner.projectId !== projectId) continue;
						discovery.candidates.set(candidate.session.id, candidate);
						if (!owner) visible.push(candidate.session);
					}
					return structuredClone(visible);
				} catch {
					if (discovery && discoveries.get(projectId) === discovery)
						discoveries.delete(projectId);
					return [];
				}
			}).catch(() => []);
		},
		importSession: async ({projectId, sessionId: input}) => {
			const sessionId = validate(nanocoderSessionIdSchema, input);
			if (getProject(projectId).scope !== 'project')
				throw new IpcFailure(
					'DENIED',
					'Standalone threads cannot import saved sessions',
				);
			return runMetadataOperation(projectId, 'import-session', async lease => {
				const existingOwner = () => {
					const existing = options.store.threads.getBySessionId(sessionId);
					if (existing && existing.projectId !== projectId)
						throw new IpcFailure(
							'DENIED',
							'This saved session belongs to another project',
						);
					if (existing && !options.store.threads.get(projectId, existing.id))
						throw new IpcFailure(
							'BUSY',
							'This thread can still be restored',
							true,
						);
					return existing;
				};
				existingOwner();
				const discovery = discoveries.get(projectId);
				if (!discovery || !currentDiscovery(projectId, discovery))
					throw new IpcFailure(
						'UNAVAILABLE',
						'Refresh saved sessions before importing',
					);
				const candidate = discovery.candidates.get(sessionId);
				if (!candidate)
					throw new IpcFailure(
						'DENIED',
						'This saved session is not available for this project',
					);
				let root: string;
				let cwd: string;
				try {
					[root, cwd] = await Promise.all([
						canonicalPath(discovery.canonicalRoot),
						canonicalPath(candidate.reportedCwd),
					]);
				} catch {
					if (discoveries.get(projectId) === discovery)
						discoveries.delete(projectId);
					throw new IpcFailure(
						'DENIED',
						'The saved session folder is no longer available',
					);
				}
				if (root !== discovery.canonicalRoot || cwd !== root) {
					if (discoveries.get(projectId) === discovery)
						discoveries.delete(projectId);
					throw new IpcFailure(
						'OUTSIDE_ROOT',
						'The saved session folder changed',
					);
				}
				projectOperations.assertMetadataCurrent(lease);
				if (
					!currentDiscovery(projectId, discovery) ||
					discovery.candidates.get(sessionId) !== candidate
				)
					throw new IpcFailure(
						'UNAVAILABLE',
						'Refresh saved sessions before importing',
					);
				const existing = existingOwner();
				if (existing) return structuredClone(existing);
				const project = getProject(projectId);
				return saveThread({
					id: randomUUID(),
					projectId,
					nanocoderSessionId: sessionId,
					title:
						titleFrom(candidate.session.title, SESSION_TITLE_LIMIT) ||
						'new thread',
					archiveState: 'active',
					runState: 'ready',
					lastActivityAt: candidate.session.lastActivityAt ?? now(),
					sessionCwd: root,
					mode: project.defaultMode,
					viewOnlyReason: null,
				});
			});
		},
	};
}
