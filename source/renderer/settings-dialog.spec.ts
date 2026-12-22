import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {defaultWorkspaceSettings} from '@/renderer/settings-controller';
import {
	SettingsDialog,
	type SettingsDialogProps,
	type SettingsSection,
} from '@/renderer/settings-dialog';
import type {BrowserSnapshot} from '@/shared/browser';
import {defaultKeyboardBindings} from '@/shared/keyboard';

const PUBLIC_SCOPE =
	"public browsing controls the desktop's in-app browser only.";
const AGENT_SCOPE =
	"when Nanocoder's own browser is enabled, Nanocoder can still reach public sites under its own approval policy.";

const idle: SettingsDialogProps['browser'] = {
	projectId: null,
	snapshot: null,
	profiles: null,
	pending: false,
	error: null,
	setProfile: () => {},
	createProfile: () => {},
	deleteProfile: () => {},
	clearData: () => {},
	setAgentPaused: () => {},
	interruptAgent: () => {},
	forgetSite: () => {},
};

const snapshot = (
	agent: Partial<BrowserSnapshot['agent']> = {},
): BrowserSnapshot => ({
	projectId: 'p1',
	sequence: 1,
	status: 'closed',
	findTarget: null,
	url: null,
	title: null,
	origin: null,
	security: null,
	canGoBack: false,
	canGoForward: false,
	blocked: null,
	downloads: [],
	reason: null,
	agent: {paused: false, busy: false, activity: [], sites: [], ...agent},
});

const inProject = (
	patch: Partial<SettingsDialogProps['browser']> = {},
): SettingsDialogProps['browser'] => ({
	...idle,
	projectId: 'p1',
	snapshot: snapshot(),
	profiles: {profiles: [{id: 'n1', name: 'work'}], current: 'project'},
	...patch,
});

// React escapes apostrophes and separates adjacent text nodes with comments.
function render(
	section: SettingsSection,
	patch: Partial<SettingsDialogProps> = {},
): string {
	return renderToStaticMarkup(
		createElement(SettingsDialog, {
			settings: defaultWorkspaceSettings,
			saving: false,
			error: null,
			effectiveTheme: 'dark',
			onChangeTheme: () => {},
			onUpdateSettings: () => {},
			browser: idle,
			gates: null,
			retention: null,
			mac: true,
			initialSection: section,
			onClose: () => {},
			...patch,
		}),
	)
		.replaceAll('<!-- -->', '')
		.replaceAll('&#x27;', "'")
		.replaceAll('&quot;', '"')
		.replaceAll('&amp;', '&');
}

const withSettings = (
	patch: Partial<SettingsDialogProps['settings']>,
): Partial<SettingsDialogProps> => ({
	settings: {...defaultWorkspaceSettings, ...patch},
});

const checkbox = (html: string, label: string) => {
	for (const match of html.matchAll(
		/<input type="checkbox"([^>]*)\/>([^<]*)<\/label>/g,
	)) {
		if (match[2] === label) return match[1];
	}
	return undefined;
};

test('browser shows a saved default address and lets it be cleared', t => {
	const html = render(
		'browser',
		withSettings({browserDefaultUrl: 'http://localhost:5173'}),
	);
	t.true(html.includes('value="http://localhost:5173"'));
	t.false(/aria-label="clear default browser address"[^>]*disabled/.test(html));
	t.false(html.includes('public sites are currently off'));
});

test('browser keeps the RISK-12 wording with both switches on', t => {
	const html = render(
		'browser',
		withSettings({publicBrowsingEnabled: true, nanocoderBrowserEnabled: true}),
	);
	t.true(checkbox(html, 'allow public sites')?.includes('checked'));
	t.true(checkbox(html, "Nanocoder's own browser")?.includes('checked'));
	t.true(html.includes(PUBLIC_SCOPE));
	t.true(html.includes(AGENT_SCOPE));
});

const bodyFont = (html: string) => {
	const trigger = html.match(
		/aria-label="Body font"[^>]*><span class="dropdown-value">([^<]*)<\/span>/,
	)?.[1];
	const list =
		html.match(
			/role="listbox" class="dropdown-list" aria-label="Body font"[^>]*>(.*?)<\/ul>/,
		)?.[1] ?? '';
	const options = [
		...list.matchAll(/data-value="([^"]*)"[^>]*>([^<]*)<\/li>/g),
	].map(([, value, label]) => ({value, label}));
	return {trigger, options};
};

test('appearance names the default body font after the font this platform renders (#207)', t => {
	const other = bodyFont(render('appearance', {mac: false}));
	t.is(other.trigger, 'platform default · Inter');
	t.deepEqual(other.options, [
		{value: 'SF Pro', label: 'platform default · Inter'},
		{value: 'Geist', label: 'Geist'},
		{value: 'Montserrat', label: 'Montserrat'},
		{value: 'Inter', label: 'Inter'},
		{value: 'Roboto', label: 'Roboto'},
		{value: 'Source Sans 3', label: 'Source Sans 3'},
	]);
	const mac = bodyFont(render('appearance', {mac: true}));
	t.is(mac.trigger, 'platform default · SF Pro');
	t.deepEqual(mac.options[0], {
		value: 'SF Pro',
		label: 'platform default · SF Pro',
	});
	const chosen = bodyFont(
		render('appearance', {...withSettings({bodyFont: 'Geist'}), mac: false}),
	);
	t.is(chosen.trigger, 'Geist');
});

test('#206 reset shortcuts is unavailable while every binding matches the defaults', t => {
	const reset = (html: string) =>
		html.match(/<button[^>]*>reset shortcuts to defaults<\/button>/)?.[0];
	const atDefaults = render('shortcuts');
	t.true(reset(atDefaults)?.includes('aria-disabled="true"'));
	const note = atDefaults.match(
		/<p id="([^"]+)" class="settings-note">shortcuts already match the defaults\.<\/p>/,
	);
	t.truthy(note);
	t.true(reset(atDefaults)?.includes(`aria-describedby="${note?.[1]}"`));
	const customHtml = render(
		'shortcuts',
		withSettings({
			keyboardBindings: {...defaultKeyboardBindings, palette: 'Mod+Shift+Y'},
		}),
	);
	const custom = reset(customHtml);
	t.truthy(custom);
	t.false(custom?.includes('aria-disabled'));
	t.false(custom?.includes('aria-describedby'));
	t.false(customHtml.includes('shortcuts already match the defaults.'));
});

test('no control is left without a name', t => {
	for (const section of [
		'profile',
		'appearance',
		'browser',
		'sessions',
		'terminal',
		'runtime',
		'shortcuts',
	] as const) {
		const html = render(section, {
			browser: inProject({
				snapshot: snapshot({busy: true, sites: ['https://docs.example']}),
			}),
		});
		for (const [button] of html.matchAll(
			/<button[^>]*>(?:<svg.*?<\/svg>)?<\/button>/g,
		))
			t.true(button.includes('aria-label='), button);
		for (const [input] of html.matchAll(/<input[^>]*type="text"[^>]*>/g))
			t.true(input.includes('aria-label='), input);
	}
});
