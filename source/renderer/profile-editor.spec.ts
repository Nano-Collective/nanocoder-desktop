import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ProfileState} from '@/renderer/profile-controller';
import {ProfileEditor} from '@/renderer/profile-editor';
import {type LocalProfile, PROFILE_NAME_PROBLEMS} from '@/shared/profile';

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

const radios = (html: string) =>
	html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];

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

test('DEC-59 roles are one radio group with a single tab stop and no clear button until one is chosen', t => {
	const none = radios(render());
	t.deepEqual(
		none.map(tag => tag.match(/tabindex="(-?\d)"/)?.[1]),
		['0', '-1', '-1', '-1'],
	);
	t.false(none.some(tag => tag.includes('aria-checked="true"')));
	t.false(render().includes('aria-label="clear role"'));

	const html = render({profile: {...profile, role: 'researcher'}});
	const chosen = radios(html);
	t.true(chosen[2].includes('aria-checked="true"'));
	t.true(chosen[2].includes('tabindex="0"'));
	t.is(chosen.filter(tag => tag.includes('tabindex="0"')).length, 1);
	t.regex(
		html,
		/<button[^>]*aria-label="clear role"[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg><\/button>/,
	);
	t.regex(html, /role="radiogroup" aria-labelledby="[^"]+"/);
});

const UNSAVED = 'Unsaved changes';
const feedback = (html: string) =>
	html.match(/<div class="profile-name-feedback">(.*?)<\/div>/)?.[1] ?? null;
const shown = (html: string) =>
	(feedback(html) ?? '').replace(
		/<p [^>]*aria-hidden="true"[^>]*>.*?<\/p>/g,
		'',
	);

test('DEC-59 a name problem marks the field and is announced', t => {
	const html = render({draftName: '  ', nameProblem: 'enter a name.'});
	t.true(html.includes('aria-invalid="true"'));
	const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
	t.truthy(describedBy);
	t.is(
		shown(html),
		`<p id="${describedBy}" class="profile-name-problem" role="alert">enter a name.</p>`,
	);
});

test('DEC-59 a typed name that is not saved yet says so, and a saved one does not', t => {
	const typed = render({draftName: 'Grace'});
	const describedBy = typed.match(/aria-describedby="([^"]+)"/)?.[1];
	t.is(
		shown(typed),
		`<p id="${describedBy}" class="settings-note">${UNSAVED}</p>`,
	);
	t.is(shown(render({draftName: ' Ada '})), '');
	t.is(shown(render()), '');
	t.false(render().includes('aria-describedby'));
	t.true(typed.includes('value="Grace"'));
});

test('DEC-59 the feedback line is always as tall as its longest message, so showing one never moves the rows below', t => {
	const sizers = (html: string) =>
		(feedback(html) ?? '').match(/<p [^>]*aria-hidden="true"[^>]*>.*?<\/p>/g) ??
		[];
	const expected = [
		...Object.values(PROFILE_NAME_PROBLEMS).map(
			message =>
				`<p class="profile-name-problem profile-name-sizer" aria-hidden="true">${message}</p>`,
		),
		`<p class="settings-note profile-name-sizer" aria-hidden="true">${UNSAVED}</p>`,
	];
	for (const state of [
		{},
		{draftName: 'Grace'},
		{draftName: '  ', nameProblem: 'enter a name.'},
	])
		t.deepEqual(sizers(render(state)), expected);
});

test('DEC-59 an uploaded avatar is named as such and upload waits for an open picker', t => {
	const html = render({
		choosing: true,
		profile: {
			...profile,
			avatar: {kind: 'image', url: 'data:image/png;base64,AA=='},
		},
	});
	t.true(html.includes('alt="your uploaded avatar"'));
	t.regex(
		html,
		/<button[^>]*aria-disabled="true"[^>]*>.*?upload image<\/button>/,
	);
	t.regex(html, /<button[^>]*disabled=""[^>]*>Save changes<\/button>/);
	t.false(render().includes('aria-disabled'));
});

test('DEC-59 the editor shows loading, then any error, before the profile arrives', t => {
	t.true(render({profile: null}).includes('loading your profile…'));
	const failed = render({
		profile: null,
		error: 'your profile could not be read.',
	});
	t.true(
		failed.includes(
			'<p class="settings-alert" role="alert">your profile could not be read.</p>',
		),
	);
	t.true(
		render({error: 'choose an image of 5 MB or less.'}).includes(
			'role="alert">choose an image of 5 MB or less.</p>',
		),
	);
});
