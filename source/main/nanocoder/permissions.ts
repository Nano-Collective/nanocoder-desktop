import type {
	CreateElicitationRequest,
	CreateElicitationResponse,
	RequestPermissionRequest,
	RequestPermissionResponse,
} from '@agentclientprotocol/sdk';
import {answerQuestions, readQuestions} from '@/main/nanocoder/question-form';
import {permissionSource} from '@/main/nanocoder/subagent-display';
import type {
	PermissionRequestInfo,
	RequestAnswer,
	TurnEvent,
	UserQuestion,
} from '@/shared/ipc';

export const MAX_PERMISSION_OPTION_ID = 200;

type Pending =
	| {
			optionIds: ReadonlyMap<string, string>;
			resolve(response: RequestPermissionResponse): void;
			release(): void;
	  }
	| {
			questions: UserQuestion[];
			resolve(response: CreateElicitationResponse): void;
			release(): void;
	  };

const CANCELLED: RequestPermissionResponse = {outcome: {outcome: 'cancelled'}};

// Holds each request until the user answers it. Nothing answers on the user's behalf (ACP-10).
export class PermissionBroker {
	private readonly pending = new Map<string, Pending>();
	private counter = 0;

	constructor(
		private readonly emit: (event: TurnEvent) => void,
		private readonly nextId = () => `permission-${++this.counter}`,
	) {}

	private onWithdrawal(id: string, signal?: AbortSignal) {
		const withdraw = () => this.cancel(id);
		signal?.addEventListener('abort', withdraw, {once: true});
		return () => signal?.removeEventListener('abort', withdraw);
	}

	private cancel(id: string) {
		const entry = this.pending.get(id);
		if (!entry) return;
		this.pending.delete(id);
		entry.release();
		if ('questions' in entry) entry.resolve({action: 'cancel'});
		else entry.resolve(CANCELLED);
		this.emit({type: 'permission-closed', id});
	}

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
			this.pending.set(id, {
				optionIds,
				resolve,
				release: this.onWithdrawal(id, signal),
			});
			this.emit({type: 'permission', request: info});
		});
	}

	elicit(
		request: CreateElicitationRequest,
		signal?: AbortSignal,
	): Promise<CreateElicitationResponse> {
		if (signal?.aborted) return Promise.resolve({action: 'cancel'});
		const questions = readQuestions(request);
		if (!questions) return Promise.resolve({action: 'cancel'});
		const id = this.nextId();
		return new Promise(resolve => {
			this.pending.set(id, {
				questions,
				resolve,
				release: this.onWithdrawal(id, signal),
			});
			this.emit({
				type: 'permission',
				request: {
					id,
					title: questions[0].prompt,
					options: [],
					question: true,
					questions,
				},
			});
		});
	}

	answer(id: string, answer: RequestAnswer): boolean {
		const entry = this.pending.get(id);
		if (!entry) return false;
		if ('questions' in entry) {
			if (typeof answer === 'string') return false;
			const content = answerQuestions(entry.questions, answer);
			if (!content) return false;
			this.pending.delete(id);
			entry.release();
			entry.resolve({action: 'accept', content});
			this.emit({type: 'permission-closed', id});
			this.emit({
				type: 'question-receipt',
				id,
				answers: entry.questions.map(({title, prompt}, index) => {
					const key = `q${index + 1}`;
					return {
						title: title === `Question ${index + 1}` ? prompt : title,
						text: content[key] ?? content[`${key}_other`],
					};
				}),
			});
		} else {
			if (typeof answer !== 'string') return false;
			const offered = entry.optionIds.get(answer);
			if (offered === undefined) return false;
			this.pending.delete(id);
			entry.release();
			entry.resolve({outcome: {outcome: 'selected', optionId: offered}});
			this.emit({type: 'permission-closed', id});
		}
		return true;
	}

	cancelAll(): void {
		for (const id of this.pending.keys()) this.cancel(id);
	}
}
