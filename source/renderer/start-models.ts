import type {DesktopApi} from '@/shared/desktop-api';
import type {
	ProjectConfigSelect,
	ProjectControls,
	StartModels,
	StartSelection,
} from '@/shared/ipc';

export interface StartModelsState {
	projectId: string | null;
	threadId: string | null;
	controls: ProjectControls | null;
	loading: boolean;
	error: string | null;
}

type Bridge = Pick<DesktopApi, 'listStartModels'>;

export interface ProviderTarget {
	projectId?: string;
	threadId?: string;
	adopt?: boolean;
}

const names = (values: string[]) => values.map(value => ({name: value, value}));

function toControls(
	projectId: string,
	threadId: string | null,
	list: StartModels,
	chosen: StartSelection | undefined,
): ProjectControls {
	if (list.providerSetup && !list.providers.length)
		return {
			projectId,
			providerSetup: true,
			revision: '',
			modelScope: 'thread',
			threadId,
			modelGate: {enabled: false, reason: 'Add a provider to send a message.'},
			configOptions: [],
		};
	const model =
		chosen?.model && list.models.includes(chosen.model)
			? chosen.model
			: list.model;
	return {
		projectId,
		...(list.providerSetup ? {providerSetup: true} : {}),
		...(list.canAddProvider ? {canAddProvider: true} : {}),
		revision: '',
		modelScope: 'thread',
		threadId,
		modelGate: {enabled: true, reason: null},
		configOptions: [
			{
				id: 'provider',
				name: 'provider',
				currentValue: list.provider,
				options: names(list.providers),
			},
			{
				id: 'model',
				name: 'model',
				currentValue: model,
				options: names(list.models),
			},
		],
	};
}

type PeerListener = (projectId: string) => Promise<unknown>;

/** Lets the drafts in one window hear that a project gained a provider, since they all list the same ones. */
export function createProviderPeers() {
	const listeners = new Set<PeerListener>();
	return {
		join(listener: PeerListener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		announce: (projectId: string, from?: PeerListener) =>
			Promise.all(
				[...listeners]
					.filter(listener => listener !== from)
					.map(listener => listener(projectId)),
			),
	};
}

export function createStartModelsController(options: {
	bridge: Bridge;
	onChange(state: StartModelsState): void;
	peers?: ReturnType<typeof createProviderPeers>;
}) {
	let state: StartModelsState = {
		projectId: null,
		threadId: null,
		controls: null,
		loading: false,
		error: null,
	};
	let disposed = false;
	let generation = 0;
	let activeKey: string | null = null;
	const held = new Map<string, StartSelection>();
	const update = (patch: Partial<StartModelsState>) => {
		state = {...state, ...patch};
		options.onChange(structuredClone(state));
	};
	const key = (projectId: string, draftKey: string) =>
		`${projectId}\n${draftKey}`;
	const load = async (
		projectId: string,
		threadId: string | null,
		provider?: string,
		requestedModel?: string,
	): Promise<StartModels | null> => {
		const at = activeKey;
		if (!at) return null;
		const scope = ++generation;
		update({loading: true, error: null});
		try {
			const result = await options.bridge.listStartModels({
				projectId,
				...(threadId ? {threadId} : {}),
				...(provider ? {provider} : {}),
			});
			if (disposed || scope !== generation) return null;
			if (
				!result.ok ||
				result.value.projectId !== projectId ||
				(provider !== undefined && result.value.provider !== provider) ||
				(requestedModel !== undefined &&
					!result.value.models.includes(requestedModel))
			) {
				update({
					error: result.ok ? 'models are unavailable' : result.error.message,
				});
				return null;
			}
			const previous = held.get(at);
			const list = result.value;
			if (provider !== undefined)
				held.set(at, {
					provider: list.provider,
					model:
						requestedModel ??
						(previous?.provider === list.provider &&
						previous.model &&
						list.models.includes(previous.model)
							? previous.model
							: list.model),
				});
			update({controls: toControls(projectId, threadId, list, held.get(at))});
			return result.value;
		} catch {
			if (!disposed && scope === generation)
				update({error: 'models are unavailable'});
			return null;
		} finally {
			if (!disposed && scope === generation) update({loading: false});
		}
	};
	const hear: PeerListener = async projectId => {
		const {threadId} = state;
		if (disposed || state.projectId !== projectId || !activeKey) return;
		await load(projectId, threadId, held.get(activeKey)?.provider);
	};
	const leave = options.peers?.join(hear);
	return {
		getState: () => structuredClone(state),
		select: async (
			projectId: string | null,
			threadId: string | null,
			draftKey = threadId,
		) => {
			if (disposed) return;
			if (!projectId || !draftKey) {
				activeKey = null;
				generation++;
				update({
					projectId: null,
					threadId: null,
					controls: null,
					loading: false,
					error: null,
				});
				return;
			}
			const at = key(projectId, draftKey);
			if (at === activeKey && threadId === state.threadId) return;
			activeKey = at;
			const choice = held.get(at);
			const controls =
				choice?.provider && choice.model
					? toControls(
							projectId,
							threadId,
							{
								projectId,
								provider: choice.provider,
								providers: [choice.provider],
								model: choice.model,
								models: [choice.model],
							},
							choice,
						)
					: null;
			update({projectId, threadId, controls});
			await load(projectId, threadId, choice?.provider);
		},
		reload: async (added?: string, model?: string, target?: ProviderTarget) => {
			const {projectId, threadId} = state;
			const announceProjectId = target?.projectId ?? projectId;
			const adopt = target?.adopt !== false;
			let result: StartModels | null = null;
			const at = activeKey;
			if (
				adopt &&
				projectId &&
				at &&
				(!target?.threadId || target.threadId === threadId) &&
				(!target?.projectId || target.projectId === projectId)
			) {
				result = await load(
					projectId,
					threadId,
					added ?? held.get(at)?.provider,
					model,
				);
			}
			if (added !== undefined && announceProjectId && !target?.threadId)
				await options.peers?.announce(announceProjectId, hear);
			return result && at ? (held.get(at)?.model ?? result.model) : null;
		},
		setConfig: async (
			id: ProjectConfigSelect['id'],
			value: string,
		): Promise<boolean> => {
			const {projectId, threadId, controls} = state;
			if (disposed || !projectId || !activeKey || !controls || state.loading)
				return false;
			const offered = controls.configOptions.find(option => option.id === id);
			if (!offered?.options.some(option => option.value === value))
				return false;
			const at = activeKey;
			if (id === 'provider') {
				if (offered.currentValue === value) return false;

				return !!(await load(projectId, threadId, value));
			}
			if (id !== 'model') return false;
			const provider = controls.configOptions.find(
				option => option.id === 'provider',
			)?.currentValue;
			held.set(at, {...(provider ? {provider} : {}), model: value});
			update({
				controls: toControls(
					projectId,
					threadId,
					listFrom(controls, value),
					held.get(at),
				),
			});
			return true;
		},
		startFor: (draftKey: string): StartSelection | undefined =>
			state.projectId ? held.get(key(state.projectId, draftKey)) : undefined,
		forget: (draftKey: string) => {
			if (state.projectId) held.delete(key(state.projectId, draftKey));
		},
		dispose() {
			disposed = true;
			generation++;
			held.clear();
			leave?.();
		},
	};
}

function listFrom(controls: ProjectControls, model: string): StartModels {
	const provider = controls.configOptions.find(o => o.id === 'provider');
	const models = controls.configOptions.find(o => o.id === 'model');
	return {
		projectId: controls.projectId,
		...(controls.providerSetup ? {providerSetup: true} : {}),
		...(controls.canAddProvider ? {canAddProvider: true} : {}),
		providers: provider?.options.map(o => o.value) ?? [],
		provider: provider?.currentValue ?? '',
		model,
		models: models?.options.map(o => o.value) ?? [],
	};
}
