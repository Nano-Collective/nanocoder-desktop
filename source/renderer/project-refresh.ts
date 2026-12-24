import type {DesktopApi} from '@/shared/desktop-api';
import type {
	IpcResult,
	NanocoderRuntime,
	ProjectInfo,
	SupervisorState,
} from '@/shared/ipc';
import {supportsTrustCommand} from '@/shared/version-policy';

const RUNTIME_UNAVAILABLE: IpcResult<NanocoderRuntime> = {
	ok: false,
	error: {
		code: 'UNAVAILABLE',
		message: 'Nanocoder runtime details could not be checked',
		retryable: true,
	},
};

export async function readNanocoderRuntime(
	desktop: Pick<DesktopApi, 'getNanocoderRuntime'>,
): Promise<IpcResult<NanocoderRuntime>> {
	try {
		return await desktop.getNanocoderRuntime();
	} catch {
		return RUNTIME_UNAVAILABLE;
	}
}

interface RefreshTarget {
	current(): boolean;
	projects(value: ProjectInfo[]): void;
	activeProject(value: string | null): void;
	standalone?(value: ProjectInfo): void;
	failed(message: string): void;
	loaded?(
		projects: ProjectInfo[],
		activeProjectId: string | null,
		standalone: ProjectInfo | null,
	): void;
}

// Standalone auto-trust requires Nanocoder 1.32.0 or later (DEC-62, ACP-20).
export function supportsStandaloneAutoArrival(version: string | null): boolean {
	return supportsTrustCommand(version);
}

// Fail closed when activeProjectId cannot be matched (for example if getStandaloneProject failed).
export function resolveActiveProject(
	projectId: string | null,
	projects: readonly ProjectInfo[],
	standalone: ProjectInfo | null,
): {
	currentProject: ProjectInfo | undefined;
	isStandalone: boolean;
	folderProject: ProjectInfo | undefined;
	folderProjectId: string | null;
} {
	const currentProject =
		standalone?.id === projectId
			? standalone
			: projects.find(project => project.id === projectId);
	const isStandalone = currentProject?.scope === 'standalone';
	const folderProject =
		currentProject?.scope === 'project' ? currentProject : undefined;
	return {
		currentProject,
		isStandalone,
		folderProject,
		folderProjectId: folderProject?.id ?? null,
	};
}

// Wait for trust and project opening to commit before model discovery, since supervisor ready fires earlier.
export function isScopeReady(input: {
	processStatus: SupervisorState['status'] | null;
	project: ProjectInfo | undefined;
	connecting: boolean;
	projectPending: boolean;
}): boolean {
	return (
		input.processStatus === 'ready' &&
		input.project?.trusted === true &&
		input.project.availability === 'available' &&
		!input.connecting &&
		!input.projectPending
	);
}

// Same-project openProject is only a no-op when the active project is already trusted, available and ready.
export function shouldConfirmProjectSwitch(input: {
	activeProjectId: string | null;
	targetProjectId: string;
	relocate: boolean;
	activeProject: ProjectInfo | undefined;
	processStatus: SupervisorState['status'] | null;
	connecting: boolean;
}): boolean {
	if (input.relocate) return input.targetProjectId === input.activeProjectId;
	if (input.targetProjectId !== input.activeProjectId) return true;
	return !(
		input.activeProject?.trusted === true &&
		input.activeProject.availability === 'available' &&
		input.processStatus === 'ready' &&
		!input.connecting
	);
}

// Suppresses the welcome screen only while initial metadata or an active standalone arrival is in flight.
export function isArrivingStandalone(input: {
	infoLoaded: boolean;
	infoAvailable: boolean;
	recoveredDatabase: boolean;
	runtimeLoaded: boolean;
	autoArrivalSupported: boolean;
	projectsLoaded: boolean;
	projectsLoadFailed: boolean;
	projectCount: number;
	standaloneAvailable: boolean;
	autoArrived: boolean;
	projectPending: boolean;
	projectId: string | null;
	isStandalone: boolean;
	hasThread: boolean;
	hasWorkspaceError: boolean;
	processStatus: SupervisorState['status'] | null;
}): boolean {
	if (!input.infoLoaded || !input.runtimeLoaded) return true;
	if (
		input.infoAvailable &&
		input.autoArrivalSupported &&
		!input.recoveredDatabase &&
		input.projectCount === 0 &&
		input.projectId === null &&
		((!input.projectsLoaded && !input.projectsLoadFailed) ||
			(input.projectsLoaded &&
				input.standaloneAvailable &&
				(!input.autoArrived || input.projectPending)))
	)
		return true;
	return (
		input.projectId !== null &&
		input.isStandalone &&
		!input.hasThread &&
		!input.hasWorkspaceError &&
		(input.projectPending ||
			input.processStatus === 'starting' ||
			input.processStatus === 'ready')
	);
}

// Main activates the terminal and browser only through openProject.
export function restoredProject(
	projects: readonly ProjectInfo[],
	activeProjectId: string | null,
	standalone?: ProjectInfo | null,
): string | null {
	const project = [...projects, ...(standalone ? [standalone] : [])].find(
		item => item.id === activeProjectId,
	);
	return project?.trusted && project.availability === 'available'
		? project.id
		: null;
}

export async function readRecentProjects(
	desktop: Pick<
		DesktopApi,
		'listProjects' | 'getUiState' | 'getStandaloneProject'
	>,
	target: RefreshTarget,
): Promise<void> {
	try {
		const [result, ui, standalone] = await Promise.all([
			desktop.listProjects({}),
			desktop.getUiState({}),
			// The project list leaves standalone out, and without it only standalone threads are missing (DEC-62).
			desktop.getStandaloneProject({}).catch(() => null),
		]);
		if (!target.current()) return;
		if (ui.ok) target.activeProject(ui.value.activeProjectId);
		if (standalone?.ok) target.standalone?.(standalone.value);
		if (result.ok) target.projects(result.value);
		if (!result.ok) target.failed(result.error.message);
		else if (!ui.ok) target.failed(ui.error.message);
		else
			target.loaded?.(
				result.value,
				ui.value.activeProjectId,
				standalone?.ok ? standalone.value : null,
			);
	} catch {
		if (target.current()) target.failed('recent projects are unavailable');
	}
}
export function subscribeProjectRefresh(
	desktop: Pick<DesktopApi, 'onProjectEvent'>,
	refresh: () => Promise<void>,
): () => void {
	const sequences = new Map<string, number>();
	let disposed = false;
	const unsubscribe = desktop.onProjectEvent(event => {
		if (disposed || event.type === 'turn') return;
		if (event.sequence <= (sequences.get(event.projectId) ?? 0)) return;
		sequences.set(event.projectId, event.sequence);
		if (
			event.type === 'projects-changed' ||
			event.type === 'project' ||
			event.type === 'project-removed' ||
			(event.type === 'supervisor' && event.state.status === 'untrusted')
		)
			void refresh();
	});
	return () => {
		disposed = true;
		unsubscribe();
		sequences.clear();
	};
}
