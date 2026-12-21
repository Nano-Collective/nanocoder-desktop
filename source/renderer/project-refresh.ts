import type {DesktopApi} from '@/shared/desktop-api';
import type {ProjectInfo} from '@/shared/ipc';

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
export function supportsStandaloneAutoArrival(version: string): boolean {
	const match =
		/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
			version,
		);
	if (!match) return false;
	const major = Number(match[1]);
	const minor = Number(match[2]);
	return major > 1 || (major === 1 && minor >= 32);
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
		else target.failed(result.error.message);
		if (result.ok && ui.ok)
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
