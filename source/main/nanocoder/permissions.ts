import type {
	RequestPermissionRequest,
	RequestPermissionResponse,
} from '@agentclientprotocol/sdk';
import {permissionSource} from '@/main/nanocoder/subagent-display';
import type {PermissionRequestInfo, TurnEvent} from '@/shared/ipc';

export const MAX_PERMISSION_OPTION_ID = 200;

interface Pending {
	optionIds: ReadonlyMap<string, string>;
	resolve(response: RequestPermissionResponse): void;
	release(): void;
}

const CANCELLED: RequestPermissionResponse = {outcome: {outcome: 'cancelled'}};

// Holds each request until the user answers it. Nothing answers on the user's behalf (ACP-10).
export class PermissionBroker {
	private readonly pending = new Map<string, Pending>();
	private counter = 0;

	constructor(
		private readonly emit: (event: TurnEvent) => void,
		private readonly nextId = () => `permission-${++this.counter}`,
	) {}

	request(
		params: RequestPermissionRequest,
		question = false,
		signal?: AbortSignal,
		schedule?: PermissionRequestInfo['schedule'],
	): Promise<RequestPermissionResponse> {
		if (signal?.aborted) return Promise.resolve(CANCELLED);
		const id = this.nextId();
		const source = permissionSource(params.toolCall);
		const offered = new Set(params.options.map(option => option.optionId));
		const optionIds = new Map<string, string>();
		let nextAlias = 0;
		const info: PermissionRequestInfo = {
			id,
			title: params.toolCall.title ?? params.toolCall.toolCallId,
			options: params.options.map(({optionId, name, kind}) => {
				let choice = optionId;
				if (!choice || choice.length > MAX_PERMISSION_OPTION_ID) {
					do {
						choice = `option-${nextAlias++}`;
					} while (offered.has(choice));
				}
				optionIds.set(choice, optionId);
				return {id: choice, name, kind};
			}),
			...(source ? {source} : {}),
			...(question ? {question: true} : {}),
			...(schedule && {schedule}),
		};
		return new Promise(resolve => {
			// A desktop question the user interrupted is withdrawn, never answered for them.
			const withdraw = () => {
				if (!this.pending.delete(id)) return;
				resolve(CANCELLED);
				this.emit({type: 'permission-closed', id});
			};
			this.pending.set(id, {
				optionIds,
				resolve,
				release: () => signal?.removeEventListener('abort', withdraw),
			});
			this.emit({type: 'permission', request: info});
			signal?.addEventListener('abort', withdraw, {once: true});
		});
	}

	// Only an option Nanocoder offered for a request that is still waiting counts.
	answer(id: string, optionId: string): boolean {
		const entry = this.pending.get(id);
		const offered = entry?.optionIds.get(optionId);
		if (!entry || offered === undefined) return false;
		this.pending.delete(id);
		entry.release();
		entry.resolve({outcome: {outcome: 'selected', optionId: offered}});
		this.emit({type: 'permission-closed', id});
		return true;
	}

	cancelAll(): void {
		for (const [id, entry] of this.pending) {
			entry.release();
			entry.resolve(CANCELLED);
			this.emit({type: 'permission-closed', id});
		}
		this.pending.clear();
	}
}
