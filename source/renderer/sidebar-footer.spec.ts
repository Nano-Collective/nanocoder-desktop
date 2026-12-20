import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {SidebarFooter} from '@/renderer/sidebar-footer';

const props: Parameters<typeof SidebarFooter>[0] = {};
const render = (patch: Partial<typeof props> = {}) =>
	renderToStaticMarkup(createElement(SidebarFooter, {...props, ...patch}));

test('footer renders one root element for the shell footer slot (A-28)', t => {
	const html = render({onOpenUsage: () => {}});
	t.true(html.startsWith('<div class="sidebar-footer">'));
	t.true(html.endsWith('</div>'));
	t.is(html.match(/<div class="sidebar-footer"/g)?.length, 1);
});

test('a missing runtime shows its reason and setup step in the footer (CHAT-15)', t => {
	t.false(render().includes('role="alert"'));
	const runtimeSetup = {
		label: 'set up Nanocoder',
		reason: 'Nanocoder was not found',
		steps: 'source' as const,
	};
	const html = render({runtimeSetup, onRuntimeSetup: () => {}});
	t.true(html.includes('<p role="alert">Nanocoder was not found</p>'));
	t.regex(html, /footer-text-button"[^>]*>set up Nanocoder<\/button>/);
	t.false(html.includes('check again'));
	t.false(render({runtimeSetup}).includes('<button'));
});

test('usage and settings buttons render only when their owner passes a callback (A-29)', t => {
	t.false(render().includes('aria-label="usage and stats"'));
	t.false(render().includes('aria-label="settings"'));
	const html = render({onOpenUsage: () => {}, onOpenSettings: () => {}});
	t.true(html.includes('aria-label="usage and stats"'));
	t.regex(
		html,
		/footer-icon-button"[^>]*><svg[^>]*lucide-chart-no-axes-column/,
	);
	t.true(html.includes('aria-label="settings"'));
	t.regex(html, /footer-icon-button"[^>]*><svg[^>]*lucide-settings/);
});

test('the local profile sits above usage and settings and opens its settings (DEC-59)', t => {
	const profile = {
		name: 'Sam Example',
		role: 'engineer' as const,
		avatar: {kind: 'generated' as const, url: 'data:image/png;base64,AA=='},
	};
	t.false(render({profile}).includes('footer-profile'));
	const html = render({
		profile,
		onOpenProfile: () => {},
		onOpenUsage: () => {},
		onOpenSettings: () => {},
	});
	t.regex(
		html,
		/<button type="button" class="footer-profile" aria-label="Sam Example, engineer, profile settings" aria-haspopup="dialog"/,
	);
	t.regex(
		html,
		/<img class="footer-profile-avatar" src="data:image\/png;base64,AA==" alt=""/,
	);
	t.true(html.includes('<span class="footer-profile-name">Sam Example</span>'));
	t.true(html.includes('<span class="footer-profile-role">engineer</span>'));
	t.true(
		html.indexOf('footer-profile') <
			html.indexOf('aria-label="usage and stats"'),
	);
	t.true(
		html.indexOf('footer-profile') < html.indexOf('aria-label="settings"'),
	);
});

test('a profile with no name or role yet shows no invented name', t => {
	const html = render({
		profile: {
			name: null,
			role: null,
			avatar: {kind: 'generated', url: 'data:image/png;base64,AA=='},
		},
		onOpenProfile: () => {},
	});
	t.true(html.includes('aria-label="your profile, profile settings"'));
	t.true(
		html.includes('<span class="footer-profile-name">your profile</span>'),
	);
	t.false(html.includes('footer-profile-role'));
});

test('no profile row while the profile is still loading', t => {
	t.false(
		render({profile: null, onOpenProfile: () => {}}).includes('footer-profile'),
	);
});
