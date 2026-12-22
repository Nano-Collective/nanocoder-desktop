import {readFile} from 'node:fs/promises';
import test from 'ava';
import {
	cssUrl,
	designUrl,
	generateTokens,
	parseDesign,
} from './generate-design-tokens.mjs';

const markdown = await readFile(designUrl, 'utf8');
const tokens = parseDesign(markdown);

test('committed CSS matches every DESIGN.md token, including both themes', async t => {
	t.is(
		await readFile(cssUrl, 'utf8'),
		generateTokens(tokens),
		'Run pnpm tokens:generate',
	);
});

test('the bundled font notice contains its complete upstream OFL licence', async t => {
	const licence = await readFile(
		new URL('../node_modules/@fontsource/fira-code/LICENSE', import.meta.url),
		'utf8',
	);
	const notices = await readFile(
		new URL('../THIRD-PARTY-NOTICES.txt', import.meta.url),
		'utf8',
	);
	t.true(notices.includes(licence.trim()));
	const build = await readFile(
		new URL('../electron-builder.yml', import.meta.url),
		'utf8',
	);
	t.true(build.includes('  - THIRD-PARTY-NOTICES.txt'));
	t.true(build.includes('  - out/**'));
});
