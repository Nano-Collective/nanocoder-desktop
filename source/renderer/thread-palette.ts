import type {PaletteAction, PaletteThread} from '@/renderer/overlay-model';
import {threadActionReason} from '@/renderer/thread-actions';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

interface ThreadControls {
	projectId: string | null;
	projectName?: string;
	standalone?: boolean;
	newShortcut?: string;
	thread: ThreadInfo | null;
	pending: boolean;
	projectBusy?: boolean;
	renameDisabledReason?: string;
	onNew(): void;
	onRename(threadId: string): void;
	onArchive(threadId: string, archived: boolean): void;
}

export function importPalette(controls: {
	ready: boolean;
	disabledReason?: string;
	onImport(): void;
}): PaletteAction[] {
	return [
		{
			id: 'session-import',
			label: 'import saved sessions',
			icon: 'import',
			keywords: 'resume history saved metadata',
			disabledReason: controls.ready
				? undefined
				: (controls.disabledReason ??
					'select a project and wait for Nanocoder to be ready'),
			run: controls.onImport,
		},
	];
}

export function threadSearchPalette(controls: {
	projectId: string | null;
	threads: readonly ThreadInfo[];
	activeThreadId: string | null;
	pending: boolean;
	onOpen(threadId: string): void;
}): PaletteThread[] {
	if (!controls.projectId) return [];
	return controls.threads
		.filter(thread => thread.projectId === controls.projectId)
		.map(thread => ({
			id: `thread-open-${thread.id}`,
			label: thread.title,
			icon: thread.archiveState === 'archived' ? 'archive' : 'thread',
			archived: thread.archiveState === 'archived',
			current: thread.id === controls.activeThreadId,
			disabledReason: controls.pending
				? 'another thread request is pending'
				: undefined,
			run: () => controls.onOpen(thread.id),
		}));
}

export function allProjectsThreadSearchPalette(controls: {
	projects: readonly ProjectInfo[];
	threads: readonly ThreadInfo[];
	activeProjectId: string | null;
	activeThreadId: string | null;
	pending: boolean;
	onOpen(projectId: string, threadId: string): void;
}): PaletteThread[] {
	const projectsById = new Map(
		controls.projects.map(project => [project.id, project]),
	);
	return controls.threads
		.flatMap((thread, index) => {
			const project = projectsById.get(thread.projectId);
			return project ? [{thread, project, index}] : [];
		})
		.sort(
			(a, b) =>
				b.thread.lastActivityAt.localeCompare(a.thread.lastActivityAt) ||
				a.index - b.index,
		)
		.map(({thread, project}) => ({
			id: `thread-open-${thread.id}`,
			label: thread.title,
			projectName: project.displayName,
			icon: thread.archiveState === 'archived' ? 'archive' : 'thread',
			archived: thread.archiveState === 'archived',
			current:
				thread.projectId === controls.activeProjectId &&
				thread.id === controls.activeThreadId,
			disabledReason: controls.pending
				? 'another thread request is pending'
				: project.availability !== 'available'
					? `folder ${project.availability}`
					: undefined,
			run: () => controls.onOpen(thread.projectId, thread.id),
		}));
}

export function threadPalette(controls: ThreadControls): PaletteAction[] {
	const selected =
		controls.thread?.projectId === controls.projectId ? controls.thread : null;
	const busy = controls.pending
		? 'another thread request is pending'
		: undefined;
	const reason = threadActionReason(
		selected,
		controls.pending,
		controls.projectBusy ?? false,
	);
	const archived = selected?.archiveState !== 'archived';
	return [
		{
			id: 'thread-new',
			label: controls.standalone
				? 'new standalone thread'
				: controls.projectName
					? `new thread in ${controls.projectName}`
					: 'new thread',
			icon: 'newThread',
			keywords: 'new chat session',
			shortcut: controls.newShortcut,
			disabledReason:
				busy ?? (controls.projectId ? undefined : 'select a project first'),
			run: () => {
				if (controls.projectId) controls.onNew();
			},
		},
		{
			id: 'thread-rename',
			label: 'rename thread',
			icon: 'rename',
			keywords: 'name chat session',
			opensDialog: true,
			disabledReason: reason ?? controls.renameDisabledReason,
			run: () => {
				if (selected) controls.onRename(selected.id);
			},
		},
		{
			id: 'thread-archive',
			label: archived ? 'archive thread' : 'unarchive thread',
			icon: 'archive',
			keywords: 'history chat session',
			opensDialog: archived,
			disabledReason: reason,
			run: () => {
				if (selected) controls.onArchive(selected.id, archived);
			},
		},
	];
}
