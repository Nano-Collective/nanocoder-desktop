import type {IpcResult} from '@/shared/ipc';
import {
	type LocalProfile,
	type ProfileApi,
	type ProfileRole,
	profileNameProblem,
} from '@/shared/profile';

export interface ProfileState {
	profile: LocalProfile | null;
	loaded: boolean;
	saving: boolean;
	choosing: boolean;
	error: string | null;
	// Text typed into the name field and not saved yet; null shows the saved name.
	draftName: string | null;
	nameProblem: string | null;
}

export class ProfileController {
	readonly #api: ProfileApi;
	readonly #listeners = new Set<() => void>();
	#state: ProfileState = {
		profile: null,
		loaded: false,
		saving: false,
		choosing: false,
		error: null,
		draftName: null,
		nameProblem: null,
	};
	#sequence = 0;
	#applied = 0;
	#pending = 0;
	// The name sent and not answered yet, so a quick correction is still sent.
	#nameInFlight: string | undefined;

	constructor(api: ProfileApi) {
		this.#api = api;
	}

	snapshot = (): ProfileState => this.#state;

	subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	async load(): Promise<void> {
		const sequence = ++this.#sequence;
		let result: IpcResult<LocalProfile>;
		try {
			result = await this.#api.get();
		} catch {
			result = failure('your profile could not be read.');
		}
		this.#settle(sequence, result);
	}

	setDraftName(value: string): void {
		this.#set({draftName: value, nameProblem: null});
	}

	async saveName(): Promise<boolean> {
		const draft = this.#state.draftName;
		if (draft === null) return true;
		const nameProblem = profileNameProblem(draft);
		if (nameProblem) {
			this.#set({nameProblem});
			return false;
		}
		const name = draft.trim();
		if (name === (this.#nameInFlight ?? this.#state.profile?.name)) {
			this.#set({draftName: null});
			return true;
		}
		this.#nameInFlight = name;
		try {
			const saved = await this.#change(() => this.#api.update({name}));
			// Text typed while the save was running stays in the field.
			if (saved && this.#state.draftName === draft)
				this.#set({draftName: null});
			return saved;
		} finally {
			if (this.#nameInFlight === name) this.#nameInFlight = undefined;
		}
	}

	setRole(role: ProfileRole | null): Promise<boolean> {
		return this.#change(() => this.#api.update({role}));
	}

	randomise(): Promise<boolean> {
		return this.#change(() => this.#api.randomiseAvatar());
	}

	async chooseImage(): Promise<boolean> {
		if (this.#state.choosing) return false;
		this.#set({choosing: true});
		try {
			return await this.#change(() => this.#api.chooseAvatarImage());
		} finally {
			this.#set({choosing: false});
		}
	}

	async #change(
		call: () => Promise<IpcResult<LocalProfile | null>>,
	): Promise<boolean> {
		const sequence = ++this.#sequence;
		this.#pending += 1;
		this.#set({saving: true});
		let result: IpcResult<LocalProfile | null>;
		try {
			result = await call();
		} catch {
			result = failure('your profile could not be saved.');
		}
		this.#pending -= 1;
		this.#set({saving: this.#pending > 0});
		this.#settle(sequence, result);
		return result.ok;
	}

	// A cancelled picker answers null and changes nothing.
	#settle(sequence: number, result: IpcResult<LocalProfile | null>): void {
		if (!result.ok) {
			if (sequence === this.#sequence) this.#set({error: result.error.message});
			return;
		}
		if (result.value === null) {
			if (sequence === this.#sequence) this.#set({error: null});
			return;
		}
		if (sequence <= this.#applied) return;
		this.#applied = sequence;
		this.#set({profile: result.value, loaded: true, error: null});
	}

	#set(patch: Partial<ProfileState>): void {
		this.#state = {...this.#state, ...patch};
		for (const listener of [...this.#listeners]) listener();
	}
}

function failure(message: string): IpcResult<never> {
	return {ok: false, error: {code: 'INTERNAL', message, retryable: true}};
}
