import {randomUUID} from 'node:crypto';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	type NanocoderConnection,
	NanocoderFailure,
} from '@/main/nanocoder/acp-client';
import {canonicalPath} from '@/main/paths';
import type {
	createProjectOperations,
	ProjectOperationLease,
} from '@/main/threads/project-operations';
import {CONFIG_UNCERTAINTY_REASON} from '@/shared/control-reasons';
import type {
	ModelRequest,
	ModelScope,
	ProjectControls,
	ProjectInfo,
	SessionInfo,
	StartModels,
	ThreadInfo,
	ThreadRequest,
	WorkspaceRequests,
} from '@/shared/ipc';

export interface ControlSessionContext {
	lease: ProjectOperationLease;
	thread: ThreadInfo;
	connection: NanocoderConnection;
	session: SessionInfo;
	source: 'new' | 'resume';
}

interface ProjectControlOptions {
	confirmProvider?(
		request:
			| WorkspaceRequests['addProvider']
			| WorkspaceRequests['providerSetup'],
	): Promise<boolean>;
	operations: ReturnType<typeof createProjectOperations>;
	runProjectOperation: ReturnType<
		typeof createProjectOperations
	>['runProjectOperation'];
	getProject(projectId: string): ProjectInfo | undefined;
	getThread(projectId: string, threadId: string): ThreadInfo | undefined;
	ensureModelProcess(request: ThreadRequest): Promise<void>;
	getConnection(
		projectId: string,
		threadId?: string,
	): NanocoderConnection | undefined;
	publishControls(controls: ProjectControls): void;
	canonicalise?(path: string): Promise<string>;
}

type PreparedSession = Omit<ControlSessionContext, 'lease'>;
interface OfferState {
	revision: string;
	sessions: Map<string, PreparedSession>;
	activeThreadId: string | null;
	selectedThreadId: string | null;
	configOptions: ProjectControls['configOptions'];
	modelScope: ModelScope;
	fingerprint: string;
	reason: string | null;
}

const missingOffers =
	'available after the first message: Nanocoder supplies model options after a session exists';
const uncertainReason = CONFIG_UNCERTAINTY_REASON;
const changed = () =>
	new IpcFailure('DENIED', 'The model options changed; choose again');

export function createProjectControls(options: ProjectControlOptions) {
	const states = new Map<string, OfferState>();
	const subscriptions = new Map<
		NanocoderConnection,
		{projectId: string; unsubscribe(): void}
	>();
	const uncertainConnections = new WeakSet<object>();
	const privateConnections = new WeakSet<NanocoderConnection>();
	const operations = options.operations;
	let disposed = false;
	const project = (projectId: string) => {
		if (disposed)
			throw new IpcFailure('AGENT_UNAVAILABLE', 'Project controls stopped');
		const owner = options.getProject(projectId);
		if (!owner) throw new IpcFailure('NOT_FOUND', 'Project not found');
		return owner;
	};
	const stateFor = (projectId: string) => {
		project(projectId);
		let state = states.get(projectId);
		if (!state) {
			state = {
				revision: randomUUID(),
				sessions: new Map(),
				activeThreadId: null,
				selectedThreadId: null,
				configOptions: [],
				modelScope: 'thread',
				fingerprint: '',
				reason: missingOffers,
			};
			states.set(projectId, state);
		}
		return state;
	};
	const eligible = (owner: ProjectInfo, source: PreparedSession) => {
		const row = options.getThread(owner.id, source.thread.id);
		return !!(
			owner.trusted &&
			owner.availability === 'available' &&
			owner.canonicalRoot === owner.sessionCwd &&
			row?.projectId === owner.id &&
			row.sessionCwd === owner.canonicalRoot &&
			row.nanocoderSessionId === source.session.id &&
			source.thread.sessionCwd === owner.canonicalRoot &&
			source.connection.agent.root === owner.canonicalRoot &&
			options.getConnection(owner.id, source.thread.id) === source.connection
		);
	};
	const scopedOffers = new WeakMap<PreparedSession, OfferState>();
	const removeSession = (state: OfferState, source: PreparedSession) => {
		state.sessions.delete(source.thread.id);
		const {connection} = source;
		for (const other of state.sessions.values())
			if (other.connection === connection) return;
		subscriptions.get(connection)?.unsubscribe();
		subscriptions.delete(connection);
	};
	const refresh = (projectId: string, force = false, threadId?: string) => {
		const owner = project(projectId);
		let state = stateFor(projectId);
		for (const source of state.sessions.values()) {
			if (!eligible(owner, source)) removeSession(state, source);
		}
		if (threadId) {
			const session = state.sessions.get(threadId);
			if (!session)
				return {
					...state,
					activeThreadId: null,
					configOptions: [],
					reason: missingOffers,
				};
			state = scopedOffers.get(session) ?? {
				...state,
				selectedThreadId: threadId,
				activeThreadId: null,
				fingerprint: '',
			};
			scopedOffers.set(session, state);
		}
		const followed = state.selectedThreadId ?? state.activeThreadId;
		const active = followed ? state.sessions.get(followed) : undefined;
		if (
			!force &&
			active &&
			operations.isBusy(projectId, active.thread.id) &&
			state.fingerprint
		)
			return state;
		const offers = active?.connection.getSessionOffers(active.session.id);
		const uncertain = active && uncertainConnections.has(active.connection);
		const configOptions = uncertain ? [] : (offers?.configOptions ?? []);
		const reason = uncertain
			? uncertainReason
			: configOptions.length
				? null
				: active
					? 'this Nanocoder offered no model options to choose from'
					: missingOffers;
		const fingerprint = JSON.stringify([
			active?.thread.id,
			active?.session.id,
			offers?.offeredModes,
			configOptions,
			reason,
		]);
		if (state.fingerprint !== fingerprint) {
			state.fingerprint = fingerprint;
			state.revision = randomUUID();
			state.activeThreadId = active?.thread.id ?? null;
			state.configOptions = structuredClone(configOptions);
			state.reason = reason;
		}
		return state;
	};
	const modelConnection = (
		{projectId, threadId}: ModelRequest,
		listing = false,
	) => {
		const owner = project(projectId);
		if (
			!owner.trusted ||
			owner.availability !== 'available' ||
			owner.canonicalRoot !== owner.sessionCwd
		)
			throw new IpcFailure('UNAVAILABLE', 'Nanocoder is not ready');
		if (threadId) {
			const row = options.getThread(projectId, threadId);
			if (
				row?.projectId !== projectId ||
				row.id !== threadId ||
				row.sessionCwd !== owner.canonicalRoot ||
				row.archiveState !== 'active' ||
				row.runState === 'view-only'
			)
				throw changed();
		}
		let connection = threadId
			? options.getConnection(projectId, threadId)
			: undefined;
		if (!connection && (!threadId || listing)) {
			const shared = options.getConnection(projectId);
			if (shared && !privateConnections.has(shared)) connection = shared;
		}
		if (connection && connection.agent.root !== owner.canonicalRoot)
			throw changed();
		return connection;
	};
	const resolveConnection = async (scope: ModelRequest, listing = false) => {
		const {projectId, threadId} = scope;
		if (!listing && operations.isBusy(projectId)) return;
		const connection = modelConnection(scope, listing);
		if (connection || !threadId || !options.getConnection(projectId))
			return connection;
		await options.ensureModelProcess({projectId, threadId});
		return modelConnection(scope);
	};
	const readyForSetup = (
		scope: ModelRequest,
		connection: NanocoderConnection,
	) =>
		!operations.isBusy(scope.projectId) &&
		modelConnection(scope) === connection;
	const setupOperation = <T>(
		{projectId, threadId}: ModelRequest,
		connection: NanocoderConnection,
		work: () => Promise<T>,
	) =>
		options.runProjectOperation(
			projectId,
			'provider-setup',
			async lease => {
				operations.bindConnection(lease, connection);
				return operations.runOwnedStep(lease, work);
			},
			{threadId},
		);

	const snapshot = (
		projectId: string,
		ignoreBusy = false,
		threadId?: string,
	): ProjectControls => {
		const state = refresh(projectId, false, threadId);
		const connection =
			options.getConnection(projectId, threadId) ??
			options.getConnection(projectId);
		const reason =
			!ignoreBusy && operations.isBusy(projectId, threadId)
				? 'stop the running turn first'
				: state.reason;
		return {
			projectId,
			...(connection?.providerSetup ? {providerSetup: true} : {}),
			...(connection?.addProvider ? {canAddProvider: true} : {}),
			revision: state.revision,
			configOptions: structuredClone(state.configOptions),
			modelScope: state.modelScope,
			threadId: state.activeThreadId,
			modelGate: reason
				? {enabled: false, reason}
				: {enabled: true, reason: null},
		};
	};
	const publish = (projectId: string) =>
		options.publishControls(snapshot(projectId, true));
	const observeConnection = (
		projectId: string,
		connection: NanocoderConnection,
	) => {
		if (subscriptions.has(connection) || !connection.observeConfigOptions)
			return;
		const unsubscribe = connection.observeConfigOptions({
			isCurrentSession: sessionId => {
				const owner = options.getProject(projectId);
				return !!(
					!disposed &&
					owner &&
					!uncertainConnections.has(connection) &&
					[...(states.get(projectId)?.sessions.values() ?? [])].some(
						source =>
							source.connection === connection &&
							source.session.id === sessionId &&
							eligible(owner, source),
					)
				);
			},
			onChange: sessionId => {
				const state = states.get(projectId);
				if (disposed || !state) return;
				const source = [...state.sessions.values()].find(
					source =>
						source.connection === connection && source.session.id === sessionId,
				);
				if (!source) return;
				const revision = state.revision;
				const previous = scopedOffers.get(source)?.revision;
				const scoped = refresh(projectId, true, source.thread.id);
				if (
					refresh(projectId, true).revision !== revision ||
					scoped.revision !== previous
				)
					publish(projectId);
			},
		});
		subscriptions.set(connection, {projectId, unsubscribe});
	};
	const invalidate = (
		projectId: string,
		reason = 'model options changed; wait for a prepared session',
	) => {
		for (const [connection, subscription] of subscriptions) {
			if (subscription.projectId !== projectId) continue;
			subscription.unsubscribe();
			subscriptions.delete(connection);
		}
		const state = states.get(projectId);
		if (!state) return;
		state.sessions.clear();
		state.activeThreadId = null;
		state.selectedThreadId = null;
		state.configOptions = [];
		state.modelScope = 'thread';
		state.reason = reason;
		state.fingerprint = '';
		state.revision = randomUUID();
		if (!disposed && options.getProject(projectId)) publish(projectId);
	};
	const bind = (lease: ProjectOperationLease, source: PreparedSession) => {
		operations.assertCurrent(lease);
		operations.bindThread(lease, source.thread.id);
		operations.bindConnection(lease, source.connection);
		operations.bindSession(lease, source.session.id);
		operations.assertCurrent(lease);
	};
	const assertRequest = (
		request: WorkspaceRequests['setProjectConfigOption'],
	) => {
		const state = refresh(request.projectId, true, request.threadId);
		const option = state.configOptions.find(
			option => option.id === request.configId,
		);
		const source =
			state.activeThreadId && state.sessions.get(state.activeThreadId);
		if (
			request.revision !== state.revision ||
			state.reason ||
			!source ||
			!option?.options.some(option => option.value === request.value)
		)
			throw changed();
		return source;
	};
	return {
		onSessionPrepared(context: ControlSessionContext) {
			const {lease, thread, connection, session, source} = context;
			if (
				thread.projectId !== lease.projectId ||
				thread.nanocoderSessionId !== session.id
			)
				throw changed();
			const prepared = {
				thread: structuredClone(thread),
				connection,
				session: structuredClone(session),
				source,
			};
			bind(lease, prepared);
			if (!eligible(project(lease.projectId), prepared)) throw changed();
			const state = stateFor(lease.projectId);
			const previous = state.sessions.get(thread.id);
			if (previous && previous.connection !== connection)
				removeSession(state, previous);
			state.sessions.set(thread.id, prepared);
			observeConnection(lease.projectId, connection);
			state.activeThreadId = thread.id;
			state.fingerprint = '';
			state.revision = randomUUID();
			refresh(lease.projectId, true);
			publish(lease.projectId);
		},
		getProjectControls({
			projectId,
			threadId,
		}: WorkspaceRequests['getProjectControls']): ProjectControls {
			return snapshot(projectId, false, threadId);
		},
		async providerSetup(input: WorkspaceRequests['providerSetup']) {
			const {projectId, request} = input;
			const owner = project(projectId);
			if (
				owner.scope === 'standalone' &&
				request.action !== 'templates' &&
				request.scope === 'project'
			)
				throw new IpcFailure(
					'DENIED',
					'Standalone threads cannot save project-scoped providers.',
				);
			if (
				request.action !== 'templates' &&
				request.scope === 'session' &&
				!input.threadId
			)
				throw new IpcFailure(
					'DENIED',
					'Start a main chat or choose a mode in this side chat before adding a temporary provider.',
				);
			const connection = await resolveConnection(input);
			if (!connection?.providerSetup || !readyForSetup(input, connection))
				throw new IpcFailure(
					'UNAVAILABLE',
					'Provider setup needs an idle, trusted project and a compatible Nanocoder version.',
				);
			if (request.action !== 'templates') {
				if (!options.confirmProvider || !(await options.confirmProvider(input)))
					return null;
				if (!readyForSetup(input, connection)) throw changed();
			}
			const setup = connection.providerSetup.bind(connection);
			return setupOperation(input, connection, async () => {
				const markPrivate =
					request.action === 'save' &&
					request.scope === 'session' &&
					!privateConnections.has(connection);
				if (markPrivate) privateConnections.add(connection);
				const result = await setup(request).catch(() => {
					throw new IpcFailure(
						'AGENT_UNAVAILABLE',
						'Check the provider name, address and credentials. Choose a unique name for each provider.',
					);
				});
				if (markPrivate && 'verificationError' in result)
					privateConnections.delete(connection);
				return result;
			});
		},
		async addProvider(request: WorkspaceRequests['addProvider']) {
			const {preset, model} = request;
			const connection = await resolveConnection(request);
			if (
				!connection?.addProvider ||
				!readyForSetup(request, connection) ||
				!options.confirmProvider
			)
				throw new IpcFailure(
					'UNAVAILABLE',
					'Provider setup requires an idle, trusted project and a compatible Nanocoder version.',
				);
			if (!(await options.confirmProvider(request))) return false;
			if (!readyForSetup(request, connection)) throw changed();
			const add = connection.addProvider.bind(connection);
			await setupOperation(request, connection, () =>
				add(preset, model).catch(() => {
					throw new IpcFailure(
						'AGENT_UNAVAILABLE',
						'Could not add the provider. Check your Nanocoder settings and any required environment key.',
					);
				}),
			);
			return true;
		},
		async listStartModels(
			request: WorkspaceRequests['listStartModels'],
		): Promise<StartModels> {
			const {projectId, provider} = request;
			const connection = await resolveConnection(request, true);
			if (!connection)
				throw new IpcFailure(
					'UNAVAILABLE',
					!request.threadId && options.getConnection(projectId)
						? 'Choose a mode in this side chat before listing its models.'
						: 'Nanocoder is not ready',
				);
			if (!connection.agent.capabilities.startModels || !connection.listModels)
				throw new IpcFailure(
					'UNSUPPORTED',
					'This version of Nanocoder cannot list models before a session exists',
				);
			let list: Awaited<ReturnType<NonNullable<typeof connection.listModels>>>;
			try {
				list = await connection.listModels(provider);
			} catch (error) {
				throw new IpcFailure(
					error instanceof NanocoderFailure && error.code === 'UNSUPPORTED'
						? 'UNSUPPORTED'
						: 'AGENT_UNAVAILABLE',
					error instanceof NanocoderFailure
						? error.message
						: 'Nanocoder could not list its models',
				);
			}
			if (modelConnection(request, true) !== connection) throw changed();
			return {
				projectId,
				...list,
				...(connection.providerSetup ? {providerSetup: true} : {}),
				...(connection.addProvider ? {canAddProvider: true} : {}),
			};
		},
		setProjectConfigOption: (
			request: WorkspaceRequests['setProjectConfigOption'],
		): Promise<ProjectControls> => {
			return options.runProjectOperation(
				request.projectId,
				'config',
				async lease => {
					const source = assertRequest(request);
					bind(lease, source);
					let root: string;
					try {
						root = await operations.runOwnedStep(lease, () =>
							(options.canonicalise ?? canonicalPath)(lease.canonicalRoot),
						);
					} catch (error) {
						if (error instanceof IpcFailure) throw error;
						throw new IpcFailure(
							'DENIED',
							'The project root changed; locate and trust it again',
						);
					}
					if (root !== lease.canonicalRoot) throw changed();
					if (assertRequest(request).connection !== source.connection)
						throw changed();
					operations.assertCurrent(lease);
					try {
						await operations.runOwnedStep(lease, () =>
							source.connection.setConfigOption(
								source.session.id,
								request.configId,
								request.value,
							),
						);
						operations.assertCurrent(lease);
						refresh(request.projectId, true, request.threadId);
						const confirmed = snapshot(
							request.projectId,
							true,
							request.threadId,
						);
						publish(request.projectId);
						return confirmed;
					} catch (error) {
						uncertainConnections.add(source.connection);
						if (
							!disposed &&
							options.getConnection(request.projectId, source.thread.id) ===
								source.connection &&
							options.getProject(request.projectId)?.canonicalRoot ===
								lease.canonicalRoot
						) {
							refresh(request.projectId, true, request.threadId);
							publish(request.projectId);
						}
						if (error instanceof IpcFailure) throw error;
						throw new IpcFailure(
							'AGENT_UNAVAILABLE',
							`Nanocoder did not confirm the model change; ${uncertainReason}`,
						);
					}
				},
				{threadId: request.threadId},
			);
		},
		invalidate,
		selectThread(projectId: string, threadId: string) {
			const state = states.get(projectId);
			if (disposed || !state || state.selectedThreadId === threadId) return;
			state.selectedThreadId = threadId;
			const revision = state.revision;
			if (refresh(projectId, true).revision !== revision) publish(projectId);
		},
		invalidateThread(projectId: string, threadId: string) {
			const state = states.get(projectId);
			const source = state?.sessions.get(threadId);
			if (!state || !source) return;
			removeSession(state, source);
			state.fingerprint = '';
			state.revision = randomUUID();
			if (!disposed && options.getProject(projectId)) publish(projectId);
		},
		assertPromptAllowed(
			context: Pick<ControlSessionContext, 'lease' | 'connection'>,
		) {
			operations.assertCurrent(context.lease);
			if (uncertainConnections.has(context.connection))
				throw new IpcFailure('AGENT_UNAVAILABLE', uncertainReason);
		},
		getOwnedSession(projectId: string, threadId: string) {
			const owner = project(projectId);
			const source = stateFor(projectId).sessions.get(threadId);
			const row = options.getThread(projectId, threadId);
			if (
				!source ||
				!row ||
				!eligible(owner, source) ||
				!source.connection.getSessionOffers(source.session.id)
			)
				return undefined;
			return {
				...source,
				thread: structuredClone(row),
			};
		},
		dispose() {
			disposed = true;
			for (const subscription of subscriptions.values())
				subscription.unsubscribe();
			subscriptions.clear();
			states.clear();
		},
	};
}
