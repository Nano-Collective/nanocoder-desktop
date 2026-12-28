import type {NanocoderConnection} from '@/main/nanocoder/acp-client';
import type {
	CapabilityGates,
	DiagnosticsSnapshot,
	ProjectEvent,
	ProjectInfo,
	SupervisorState,
} from '@/shared/ipc';

// Thread processes always launch at their main-owned project's canonical root.
export interface NanocoderSupervisor {
	ensureProcess(
		project: ProjectInfo,
		threadId?: string,
	): Promise<SupervisorState>;
	getState(projectId: string, threadId?: string): SupervisorState;
	getConnection(projectId: string, threadId?: string): NanocoderConnection;
	stop(projectId: string, threadId?: string): Promise<SupervisorState>;
	// Cancels a turn that has not started: `abandon` and a stop follow only if it does not settle in time.
	cancelPreparation(
		projectId: string,
		settled: Promise<void>,
		abandon: () => void,
		threadId?: string,
	): Promise<void>;
	restart(project: ProjectInfo): Promise<SupervisorState>;
	getCapabilityGates(projectId: string, threadId?: string): CapabilityGates;
	getDiagnostics(projectId: string): DiagnosticsSnapshot;
	subscribe(listener: (event: ProjectEvent) => void): () => void;
	close(): Promise<void>;
}
