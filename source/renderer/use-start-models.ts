import {useEffect, useRef, useState} from 'react';
import {
	createProviderPeers,
	createStartModelsController,
	type ProviderTarget,
	type StartModelsState,
} from '@/renderer/start-models';
import type {ProjectConfigSelect} from '@/shared/ipc';

const peers = createProviderPeers();

export function useStartModels(
	projectId: string | null,
	threadId: string | null,
	active: boolean,
	draftKey = threadId,
) {
	const [state, setState] = useState<StartModelsState | null>(null);
	const model = useRef<ReturnType<typeof createStartModelsController> | null>(
		null,
	);
	useEffect(() => {
		const current = createStartModelsController({
			bridge: window.desktop,
			onChange: setState,
			peers,
		});
		model.current = current;
		setState(current.getState());
		return () => {
			current.dispose();
			if (model.current === current) model.current = null;
		};
	}, []);
	useEffect(() => {
		void model.current?.select(active ? projectId : null, threadId, draftKey);
	}, [active, projectId, threadId, draftKey]);
	return {
		controls:
			active && state?.projectId === projectId && state.threadId === threadId
				? state.controls
				: null,
		loading:
			active &&
			!!projectId &&
			!!draftKey &&
			(state?.projectId !== projectId ||
				state.threadId !== threadId ||
				state.loading),
		error: state?.error ?? null,
		setConfig: (id: ProjectConfigSelect['id'], value: string) =>
			model.current?.setConfig(id, value) ?? Promise.resolve(false),
		reload: (
			preset: string,
			requestedModel?: string,
			target?: ProviderTarget,
		) =>
			model.current?.reload(preset, requestedModel, target) ??
			Promise.resolve(null),
		startFor: (id: string) => model.current?.startFor(id),
		forget: (id: string) => model.current?.forget(id),
	};
}
