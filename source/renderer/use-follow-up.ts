import {useCallback, useEffect, useRef, useState} from 'react';
import {
	createFollowUpController,
	type FollowUpClaim,
	type FollowUpViewState,
	type StashClaim,
} from '@/renderer/composer-queue';

const emptyFollowUp: FollowUpViewState = {
	projectId: null,
	threadId: null,
	loaded: false,
	followUp: null,
	citations: [],
	stashes: [],
	pending: false,
	citationPending: false,
	stashPending: false,
	draftPending: false,
	claiming: null,
	error: null,
};

export function useFollowUp(projectId: string | null, threadId: string | null) {
	const [state, setState] = useState<FollowUpViewState>(emptyFollowUp);
	const model = useRef<ReturnType<typeof createFollowUpController> | null>(
		null,
	);
	useEffect(() => {
		const current = createFollowUpController({
			bridge: window.desktop.composer,
			onChange: setState,
		});
		model.current = current;
		setState(current.getState());
		return () => {
			current.dispose();
			if (model.current === current) model.current = null;
		};
	}, []);
	useEffect(() => {
		void model.current?.select(projectId, threadId);
	}, [projectId, threadId]);
	const matches = state.projectId === projectId && state.threadId === threadId;
	const refresh = useCallback(
		() => model.current?.refresh() ?? Promise.resolve(),
		[],
	);
	const queue = useCallback(
		(text: string) => model.current?.queue(text) ?? Promise.resolve(false),
		[],
	);
	const clear = useCallback(
		() => model.current?.clear() ?? Promise.resolve(false),
		[],
	);
	const hold = useCallback(
		() => model.current?.hold() ?? Promise.resolve(false),
		[],
	);
	const addCitation = useCallback(
		(rowKey: string, quote: string, comment?: string) =>
			model.current?.addCitation(rowKey, quote, comment) ??
			Promise.resolve(false),
		[],
	);
	const removeCitation = useCallback(
		(citationId: string) =>
			model.current?.removeCitation(citationId) ?? Promise.resolve(false),
		[],
	);
	const dropCitations = useCallback((citationIds: readonly string[]) => {
		model.current?.dropCitations(citationIds);
	}, []);
	const stashDraft = useCallback(
		(text: string) => model.current?.stashDraft(text) ?? Promise.resolve(false),
		[],
	);
	const claimStash = useCallback(
		(stashId?: string): Promise<StashClaim> =>
			model.current?.claimStash(stashId) ??
			Promise.resolve({status: 'unavailable'}),
		[],
	);
	const consumeStash = useCallback(
		(stashId: string, claimToken: string): Promise<boolean> =>
			model.current?.consumeStash(stashId, claimToken) ??
			Promise.resolve(false),
		[],
	);
	const claimAuto = useCallback(
		(): Promise<FollowUpClaim> =>
			model.current?.claimAuto() ?? Promise.resolve({status: 'unavailable'}),
		[],
	);
	const claimManual = useCallback(
		(): Promise<FollowUpClaim> =>
			model.current?.claimManual() ?? Promise.resolve({status: 'unavailable'}),
		[],
	);
	return {
		loaded: matches && state.loaded,
		followUp: matches ? state.followUp : null,
		citations: matches ? state.citations : [],
		stashes: matches ? state.stashes : [],
		pending: matches && state.pending,
		citationPending: matches && state.citationPending,
		stashPending: matches && state.stashPending,
		draftPending: matches && state.draftPending,
		error: matches ? state.error : null,
		refresh,
		queue,
		clear,
		hold,
		addCitation,
		removeCitation,
		dropCitations,
		stashDraft,
		claimStash,
		consumeStash,
		claimAuto,
		claimManual,
	};
}
