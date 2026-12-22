import type {IpcResult} from '@/shared/ipc';
import {
	type LocalProfile,
	type ProfileApi,
	type ProfilePatch,
	type ProfileRole,
	profileNameProblem,
} from '@/shared/profile';

export interface ProfileState {
	profile: LocalProfile | null;
	choosing: boolean;
	error: string | null;
	// Text typed into the name field and not saved yet; null shows the saved name.
	draftName: string | null;
	nameProblem: string | null;
}

interface NameSave {
	name: string;
	done: Promise<boolean>;
}

// Each part of the profile keeps its own error, so a save of one part never
// hides why another was refused.
type Part = 'load' | 'name' | 'role' | 'avatar';

export class ProfileController {
	readonly #api: ProfileApi;
	readonly #listeners = new Set<() => void>();
	#state: ProfileState = {
		profile: null,
		choosing: false,
		error: null,
		draftName: null,
		nameProblem: null,
	};
	#sequence = 0;
	#applied = 0;
	readonly #latest: Record<Part, number> = {
		load: 0,
		name: 0,
		role: 0,
		avatar: 0,
	};
	readonly #errors = new Map<Part, string>();
	#nameSave: NameSave | undefined;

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
		const sequence = this.#next('load');
		let result: IpcResult<LocalProfile>;
		try {
			result = await this.#api.get();
		} catch {
			result = failure('your profile could not be read.');
		}
		this.#settle('load', sequence, result);
	}

	async saveSettings(patch: ProfilePatch): Promise<string | null> {
		const sequence = this.#next('load');
		const result = await this.#api.update(patch);
		if (!result.ok) return result.error.message;
		if (!this.#settle('load', sequence, result)) void this.load();
		return null;
	}

	setDraftName(value: string): void {
		this.#set({draftName: value, nameProblem: null});
	}

	saveName(): Promise<boolean> {
		const draft = this.#state.draftName;
		if (draft === null) return Promise.resolve(true);
		const nameProblem = profileNameProblem(draft);
		if (nameProblem) {
			this.#set({nameProblem});
			return Promise.resolve(false);
		}
		const name = draft.trim();
		if (this.#nameSave?.name === name) return this.#nameSave.done;
		if (!this.#nameSave && name === this.#state.profile?.name) {
			this.#errors.delete('name');
			this.#set({draftName: null, error: this.#shownError()});
			return Promise.resolve(true);
		}
		let save: NameSave | undefined;
		const done = this.#change('name', () => this.#api.update({name})).then(
			saved => {
				const current = this.#nameSave === save;
				if (current) this.#nameSave = undefined;
				// Text typed while the save was running, or a newer save, keeps the field.
				if (saved && current && this.#state.draftName?.trim() === name)
					this.#set({draftName: null});
				return saved;
			},
		);
		save = {name, done};
		this.#nameSave = save;
		return done;
	}

	setRole(role: ProfileRole | null): Promise<boolean> {
		return this.#change('role', () => this.#api.update({role}));
	}

	randomise(): Promise<boolean> {
		return this.#change('avatar', () => this.#api.randomiseAvatar());
	}

	async chooseImage(): Promise<boolean> {
		if (this.#state.choosing) return false;
		this.#set({choosing: true});
		try {
			return await this.#change('avatar', () => this.#api.chooseAvatarImage());
		} finally {
			this.#set({choosing: false});
		}
	}

	#next(part: Part): number {
		this.#latest[part] = ++this.#sequence;
		return this.#sequence;
	}

	async #change(
		part: Part,
		call: () => Promise<IpcResult<LocalProfile | null>>,
	): Promise<boolean> {
		const sequence = this.#next(part);
		let result: IpcResult<LocalProfile | null>;
		try {
			result = await call();
		} catch {
			result = failure('your profile could not be saved.');
		}
		if (!this.#settle(part, sequence, result)) void this.load();
		return result.ok;
	}

	// A cancelled picker answers null and changes nothing. Returns false for a
	// saved change whose answer arrived after a newer one, which main may have
	// applied later, so the profile is read again.
	#settle(
		part: Part,
		sequence: number,
		result: IpcResult<LocalProfile | null>,
	): boolean {
		// Only the newest request for a part decides whether that part failed.
		if (sequence === this.#latest[part]) {
			this.#errors.delete(part);
			if (!result.ok) this.#errors.set(part, result.error.message);
		}
		const error = this.#shownError();
		if (!result.ok || result.value === null || sequence <= this.#applied) {
			this.#set({error});
			return !result.ok || result.value === null;
		}
		this.#applied = sequence;
		this.#set({profile: result.value, error});
		return true;
	}

	#shownError(): string | null {
		return [...this.#errors.values()].at(-1) ?? null;
	}

	#set(patch: Partial<ProfileState>): void {
		this.#state = {...this.#state, ...patch};
		for (const listener of [...this.#listeners]) listener();
	}
}

function failure(message: string): IpcResult<never> {
	return {ok: false, error: {code: 'INTERNAL', message, retryable: true}};
}
