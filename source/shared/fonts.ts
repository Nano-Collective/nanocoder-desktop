export const bodyFonts = [
	'SF Pro',
	'Geist',
	'Montserrat',
	'Inter',
	'Roboto',
	'Source Sans 3',
] as const;
export const codeFonts = [
	'Fira Code',
	'Geist Mono',
	'JetBrains Mono',
	'IBM Plex Mono',
	'Source Code Pro',
] as const;

// 'SF Pro' is the saved name of the platform default, which renders bundled Inter off macOS.
export function bodyFontLabel(
	font: (typeof bodyFonts)[number],
	mac: boolean,
): string {
	if (font !== 'SF Pro') return font;
	return `platform default · ${mac ? 'SF Pro' : 'Inter'}`;
}
