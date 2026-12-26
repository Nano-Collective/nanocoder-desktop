import type {DesktopApi} from '@/shared/desktop-api';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

type Lists = ReadonlyMap<string, readonly ThreadInfo[] | null>;

export interface ArchivedState {
	lists: Lists;
	pending?: ThreadInfo;
	failed?: ThreadInfo;
}

export function createArchivedChats({
	bridge,
	projectIds,
	onChange,
}: {
	bridge: Pick<DesktopApi, 'listThreads' | 'archiveThread' | 'onProjectEvent'>;
	projectIds: readonly string[];
	onChange(state: ArchivedState): void;
}) {
	let state: ArchivedState = {lists: new Map()};
	const sequences = new Map(projectIds.map(id => [id, 0]));
	const loading = new Map<string, Map<string, ThreadInfo | null>>();
	const update = (patch: Partial<ArchivedState>) => {
		state = {...state, ...patch};
		onChange(state);
	};
	const load = async (projectId: string) => {
		if (loading.has(projectId) || state.lists.get(projectId)) return;
		const changes = new Map<string, ThreadInfo | null>();
		loading.set(projectId, changes);
		if (state.lists.has(projectId)) {
			const lists = new Map(state.lists);
			lists.delete(projectId);
			update({lists});
		}
		const result = await bridge
			.listThreads({projectId, archiveState: 'archived'})
			.catch(() => null);
		if (!loading.delete(projectId)) return;
		const rows = result?.ok
			? result.value.filter(
					row =>
						row.projectId === projectId &&
						row.archiveState === 'archived' &&
						!changes.has(row.id),
				)
			: null;
		for (const thread of changes.values()) if (thread) rows?.push(thread);
		update({lists: new Map(state.lists).set(projectId, rows)});
	};
	const unsubscribe = bridge.onProjectEvent(event => {
		const {projectId, sequence} = event;
		const previous = sequences.get(projectId);
		if (previous === undefined || sequence <= previous) return;
		if (event.type === 'project-removed') {
			sequences.delete(projectId);
			loading.delete(projectId);
			update({
				lists: new Map(state.lists).set(projectId, []),
				pending:
					state.pending?.projectId === projectId ? undefined : state.pending,
			});
			return;
		}
		if (event.type !== 'thread' && event.type !== 'thread-removed') return;
		if (event.type === 'thread' && event.thread.projectId !== projectId) return;
		sequences.set(projectId, sequence);
		const id = event.type === 'thread' ? event.thread.id : event.threadId;
		const archived =
			event.type === 'thread' && event.thread.archiveState === 'archived'
				? event.thread
				: null;
		const changes = loading.get(projectId);
		if (changes) {
			changes.set(id, archived);
			return;
		}
		if (
			state.pending?.projectId === projectId &&
			state.pending.id === id &&
			(archived || event.type === 'thread-removed')
		)
			update({pending: undefined});
		const rows = state.lists.get(projectId);
		if (!rows || (!archived && !rows.some(row => row.id === id))) return;
		const next = rows.filter(row => row.id !== id);
		if (archived) next.push(archived);
		update({lists: new Map(state.lists).set(projectId, next)});
	});
	return {
		load: () => Promise.all([...sequences.keys()].map(load)),
		async restore(thread: ThreadInfo) {
			const {projectId, id: threadId} = thread;
			if (
				state.pending ||
				!sequences.has(projectId) ||
				!state.lists.get(projectId)?.includes(thread)
			)
				return false;
			update({pending: thread, failed: undefined});
			const result = await bridge
				.archiveThread({projectId, threadId, archived: false})
				.catch(() => null);
			if (!sequences.has(projectId) || state.pending !== thread) return false;
			if (
				!result?.ok ||
				result.value.projectId !== projectId ||
				result.value.id !== threadId ||
				result.value.archiveState !== 'active'
			) {
				update({pending: undefined, failed: thread});
				return false;
			}
			const rows = state.lists.get(projectId) ?? [];
			update({
				pending: undefined,
				lists: new Map(state.lists).set(
					projectId,
					rows.filter(row => row !== thread),
				),
			});
			return true;
		},
		dispose() {
			unsubscribe();
			sequences.clear();
			loading.clear();
		},
	};
}

export function archivedRows(
	projects: readonly ProjectInfo[],
	lists: Lists,
	query: string,
	projectId: string,
) {
	const chats = projects.flatMap(project =>
		(lists.get(project.id) ?? []).map(thread => ({project, thread})),
	);
	const words = query.trim().toLocaleLowerCase().split(/\s+/);
	const rows = chats.filter(({project, thread}) => {
		if (projectId && project.id !== projectId) return false;
		const label = `${thread.title} ${project.displayName}`.toLocaleLowerCase();
		return words.every(word => label.includes(word));
	});
	rows.sort(
		(a, b) =>
			(Date.parse(b.thread.lastActivityAt) || 0) -
			(Date.parse(a.thread.lastActivityAt) || 0),
	);
	return {count: chats.length, rows};
}
