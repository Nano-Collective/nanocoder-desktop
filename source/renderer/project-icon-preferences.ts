import {
	Apple,
	Atom,
	Box,
	Braces,
	Cloud,
	CodeXml as Code,
	Coffee,
	Compass,
	Database,
	Diamond,
	Feather,
	Flame,
	Flower2 as Flower,
	Folder,
	Gamepad2 as Gamepad,
	Earth as Globe,
	Layers,
	Leaf,
	Lightbulb,
	Mountain,
	Notebook,
	Orbit,
	Origami,
	Palette,
	Puzzle,
	Radio,
	Rocket,
	Terminal,
	Waves,
	Wind,
} from 'lucide-react';
import {fnv1a} from 'palletface';
import {z} from 'zod';

export const symbols = {
	Waves,
	Layers,
	Origami,
	Orbit,
	Box,
	Folder,
	Terminal,
	Braces,
	Code,
	Database,
	Atom,
	Rocket,
	Globe,
	Compass,
	Gamepad,
	Cloud,
	Mountain,
	Wind,
	Leaf,
	Flower,
	Feather,
	Flame,
	Apple,
	Coffee,
	Notebook,
	Lightbulb,
	Puzzle,
	Diamond,
	Radio,
	Palette,
};
export const iconGlyphs = Object.keys(symbols) as (keyof typeof symbols)[];
export const iconColours = [
	'Blue',
	'Mint',
	'Green',
	'Yellow',
	'Orange',
	'Pink',
	'Purple',
	'Grey',
] as const;

const preference = z.object({
	kind: z.enum(['icon', 'sprite', 'letters']),
	glyph: z.enum(iconGlyphs),
	colour: z.enum(iconColours),
});
export type IconPreference = z.infer<typeof preference>;

const entry = z.tuple([z.uuid(), preference]);
const maxIcons = 512;

export function readProjectIcons(raw: string | null) {
	const icons = new Map<string, IconPreference>();
	if (!raw || raw.length > 65536) return icons;
	let saved: unknown;
	try {
		saved = JSON.parse(raw);
	} catch {
		return icons;
	}
	if (Array.isArray(saved)) {
		for (const value of saved.slice(-maxIcons)) {
			const parsed = entry.safeParse(value);
			if (parsed.success) icons.set(...parsed.data);
		}
	}
	return icons;
}

export function defaultProjectIcon(id: string): IconPreference {
	const seed = fnv1a(id);
	return {
		kind: 'icon',
		glyph: iconGlyphs[seed % iconGlyphs.length],
		colour:
			iconColours[Math.floor(seed / iconGlyphs.length) % iconColours.length],
	};
}

export function changeProjectIcon(
	icons: ReadonlyMap<string, IconPreference>,
	id: string,
	draft: IconPreference,
) {
	const parsed = entry.safeParse([id, draft]);
	if (!parsed.success) return icons;
	const choice = parsed.data[1];
	const initial = defaultProjectIcon(id);
	const next = new Map(icons);
	next.delete(id);
	if (
		choice.kind !== 'icon' ||
		choice.glyph !== initial.glyph ||
		choice.colour !== initial.colour
	) {
		next.set(id, choice);
	}
	const oldest = next.keys().next().value;
	if (next.size > maxIcons && oldest !== undefined) next.delete(oldest);
	return next;
}

const graphemes = new Intl.Segmenter();

export function projectLetters(name: string) {
	const letters = [];
	for (const {segment} of graphemes.segment(name.trim())) {
		letters.push(segment);
		if (letters.length === 2) break;
	}
	return letters.join('').toUpperCase() || '?';
}
