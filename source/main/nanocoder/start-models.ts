import type {StartSelection} from '@/shared/ipc';

const START_WITH_META = 'nanocoder/startWith';

export interface StartModelList {
	providers: string[];
	provider: string;
	model: string;
	models: string[];
}

const MAX_NAMES = 2_000;
const MAX_NAME_LENGTH = 512;
const CONTROL = /[\u0000-\u001f\u007f]/u;

const name = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length > 0 &&
	value.length <= MAX_NAME_LENGTH &&
	!CONTROL.test(value);

const names = (value: unknown): value is string[] =>
	Array.isArray(value) && value.length <= MAX_NAMES && value.every(name);

export function parseStartModels(value: unknown): StartModelList | null {
	if (typeof value !== 'object' || value === null) return null;
	const {providers, provider, model, models} = value as Record<string, unknown>;
	if (!names(providers) || !names(models) || !name(provider) || !name(model))
		return null;
	return {providers: [...providers], provider, model, models: [...models]};
}

export function startWithMeta(start?: StartSelection): {
	[START_WITH_META]?: StartSelection;
} {
	const chosen: StartSelection = {};
	if (start?.provider) chosen.provider = start.provider;
	if (start?.model) chosen.model = start.model;
	return Object.keys(chosen).length > 0 ? {[START_WITH_META]: chosen} : {};
}
