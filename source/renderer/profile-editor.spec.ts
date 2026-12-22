import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ProfileState} from '@/renderer/profile-controller';
import {ProfileEditor} from '@/renderer/profile-editor';
import {type LocalProfile} from '@/shared/profile';

const profile: LocalProfile = {
	name: 'Ada',
	role: null,
	avatar: {kind: 'generated', url: 'data:image/svg+xml;base64,AA=='},
};
const loaded: ProfileState = {
	profile,
	choosing: false,
	error: null,
	draftName: null,
	nameProblem: null,
};

function render(state: Partial<ProfileState> = {}) {
	return renderToStaticMarkup(
		createElement(ProfileEditor, {
			state: {...loaded, ...state},
			onDraftName: () => {},
			onValidateName: () => {},
			onSave: () => {},
			onDiscard: () => {},
			dirty: true,
			saving: false,
			saved: false,
			onRole: () => {},
			onRandomise: () => {},
			onUpload: () => {},
		}),
	);
}

test('DEC-59 the editor shows avatar, name and role rows with British copy', t => {
	const html = render();
	for (const label of ['avatar', 'name', 'role'])
		t.regex(html, new RegExp(`class="profile-label"[^>]*>${label}<`));
	t.regex(
		html,
		/<img class="profile-avatar" src="data:image\/svg\+xml;base64,AA==" alt="your generated avatar" width="42" height="42"/,
	);
	t.true(html.includes('upload image</button>'));
	t.true(html.includes('randomise</button>'));
	t.false(/randomize/i.test(html));
	t.true(html.includes('value="Ada"'));
	t.true(
		html.includes(
			'your profile stays on this device and is never sent anywhere.',
		),
	);
	t.false(html.includes('role="alert"'));
});
