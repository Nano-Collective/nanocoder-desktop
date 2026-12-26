import test from 'ava';
import {pixelSprite} from 'palletface';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
	changeProjectIcon,
	defaultProjectIcon,
	iconColours,
	iconGlyphs,
	projectLetters,
	readProjectIcons,
} from '@/renderer/project-icon-preferences';
import {ProjectIcon, ProjectIconSettings} from '@/renderer/project-icons';
import type {ProjectInfo} from '@/shared/ipc';

const id = '11111111-1111-4111-8111-111111111111';
const mark = {kind: 'letters', glyph: 'Rocket', colour: 'Pink'} as const;
const project: ProjectInfo = {
	id,
	scope: 'project',
	displayName: 'Tide',
	canonicalRoot: '/fixture/tide',
	sessionCwd: '/fixture/tide',
	trusted: true,
	defaultMode: 'normal',
	availability: 'available',
	createdAt: '2026-01-01T00:00:00.000Z',
	lastOpenedAt: '2026-01-01T00:00:00.000Z',
};

test('CHAT-03: each project ID has a stable default from the icon picker', t => {
	const mark = defaultProjectIcon(id);
	t.is(mark.kind, 'icon');
	t.is(iconGlyphs.length, 30);
	t.is(iconColours.length, 8);
	t.true(iconGlyphs.includes(mark.glyph));
	t.true(iconColours.includes(mark.colour));
	t.deepEqual(defaultProjectIcon(id), mark);
	t.notDeepEqual(
		defaultProjectIcon('22222222-2222-4222-8222-222222222222'),
		mark,
	);
});

test('CHAT-03: project letters use the first two whole graphemes, not initials', t => {
	t.is(projectLetters('  Tide Pool'), 'TI');
	t.is(projectLetters('a\u0308👩🏽‍💻b'), 'A\u0308👩🏽‍💻');
	t.is(projectLetters('🇮🇳'), '🇮🇳');
	t.is(projectLetters('  '), '?');
});

test('CHAT-03: damaged preferences cannot supply paths, images or CSS', t => {
	const raw = JSON.stringify([
		[id, {...mark, path: '/private', src: 'https://example.test'}],
		['/private', mark],
		[crypto.randomUUID(), {...mark, kind: 'image'}],
		[crypto.randomUUID(), {...mark, glyph: 'constructor'}],
		[crypto.randomUUID(), {...mark, colour: 'url(https://example.test)'}],
		null,
	]);
	t.deepEqual([...readProjectIcons(raw)], [[id, mark]]);
	for (const value of [null, '{', '{}', ' '.repeat(65536) + raw]) {
		t.is(readProjectIcons(value).size, 0);
	}
});

test('CHAT-03: saving or resetting changes only one ID and preserves Undo', t => {
	const other = crypto.randomUUID();
	const before = new Map([[other, mark]]);
	const draft = {...mark, displayName: 'secret', canonicalRoot: '/private'};
	const after = changeProjectIcon(before, id, draft);
	t.false(before.has(id));
	t.deepEqual(
		[...after],
		[
			[other, mark],
			[id, mark],
		],
	);
	t.deepEqual(readProjectIcons(JSON.stringify([...after])), after);
	t.deepEqual(changeProjectIcon(after, id, defaultProjectIcon(id)), before);
	t.deepEqual(changeProjectIcon(after, '/private', mark), after);
});

test('CHAT-03: keep at most 512 preferences, including recent edits', t => {
	const before = new Map([[id, mark]]);
	for (let i = 0; i < 511; i++) before.set(crypto.randomUUID(), mark);
	const updated = changeProjectIcon(before, id, {...mark, kind: 'sprite'});
	const newest = crypto.randomUUID();
	const after = changeProjectIcon(updated, newest, mark);
	t.is(after.size, 512);
	t.is(after.get(id)?.kind, 'sprite');
	t.deepEqual(after.get(newest), mark);
	t.deepEqual(readProjectIcons(JSON.stringify([...after])), after);
});

test('DEC-62: standalone keeps the chat symbol and is never editable', t => {
	const standalone: ProjectInfo = {...project, scope: 'standalone'};
	const html = renderToStaticMarkup(
		createElement(ProjectIcon, {project: standalone}),
	);
	t.regex(html, /lucide-messages-square/);
	const settings = renderToStaticMarkup(
		createElement(ProjectIconSettings, {
			projects: [standalone],
			projectId: id,
			onSelect() {},
		}),
	);
	t.notRegex(settings, /fixture|Choose icon for|Save icon/);
});

test('CHAT-03: preview uses the offline PalletFace sprite for the project ID', t => {
	const html = renderToStaticMarkup(
		createElement(ProjectIconSettings, {
			projects: [project],
			projectId: id,
			onSelect() {},
		}),
	);
	t.true(
		html.includes(
			`data:image/svg+xml,${encodeURIComponent(pixelSprite('NanoCoder:' + id, 96))}`,
		),
	);
});
