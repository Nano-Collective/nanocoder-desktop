import type {DropdownOption} from '@/renderer/dropdown';

type Favourite = [string, string];
const key = 'nanocoder.model-favourites.v1';
const limit = 250;

export function readFavourites(raw: string): Favourite[] {
	try {
		const pairs: unknown = JSON.parse(raw);
		if (Array.isArray(pairs))
			return pairs
				.filter(
					(pair): pair is Favourite =>
						Array.isArray(pair) &&
						pair.length === 2 &&
						pair.every(part => typeof part === 'string'),
				)
				.slice(-limit);
	} catch {}
	return [];
}

export function loadFavourites() {
	try {
		return readFavourites(localStorage.getItem(key) ?? '[]');
	} catch {
		return [];
	}
}

export function toggleFavourite(
	saved: Favourite[],
	provider: string,
	value: string,
) {
	const next = saved.filter(([p, m]) => p !== provider || m !== value);
	if (next.length === saved.length) next.push([provider, value]);
	const bounded = next.slice(-limit);
	try {
		localStorage.setItem(key, JSON.stringify(bounded));
	} catch {}
	return bounded;
}

export function filterModels(
	options: DropdownOption[],
	provider: string,
	query: string,
	favourites?: Favourite[],
) {
	const text = query.trim().toLowerCase();
	return options.filter(
		({label, value}) =>
			(!favourites ||
				favourites.some(([p, m]) => p === provider && m === value)) &&
			(label.toLowerCase().includes(text) ||
				value.toLowerCase().includes(text)),
	);
}
