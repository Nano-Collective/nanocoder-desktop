import test from 'ava';
import {handleRequest, type Sender} from '@/main/ipc/handle-request';
import {registerProfileHandlers} from '@/main/ipc/profile';
import type {ProfileService} from '@/main/profile/profile-service';
import {APP_ORIGIN} from '@/main/security';
import type {IpcResult} from '@/shared/ipc';
import {type LocalProfile, PROFILE_CHANNELS} from '@/shared/profile';

const sender: Sender = {url: `${APP_ORIGIN}/index.html`, isMainFrame: true};
const profile: LocalProfile = {
	name: null,
	role: null,
	avatar: {kind: 'generated', url: 'data:image/svg+xml;base64,'},
};

type Channel = keyof typeof PROFILE_CHANNELS;
type Handler = (
	payload: unknown,
	source?: Sender,
) => Promise<IpcResult<unknown>>;

function fixture(service?: Partial<ProfileService>) {
	const handlers = new Map<string, Handler>();
	const calls: Array<{channel: Channel; request?: unknown}> = [];
	const record =
		(channel: Channel, answer: () => unknown) => async (request?: unknown) => {
			calls.push({channel, ...(request !== undefined && {request})});
			return answer();
		};
	const active =
		service &&
		({
			get: record('get', () => profile),
			update: record('update', () => profile),
			randomiseAvatar: record('randomiseAvatar', () => profile),
			chooseAvatarImage: record('chooseAvatarImage', () => null),
			...service,
		} as ProfileService);
	registerProfileHandlers(
		(channel, schema, handler, allowedOrigins) => {
			handlers.set(channel, (payload, source = sender) =>
				handleRequest({
					sender: source,
					payload,
					schema,
					handler,
					allowedOrigins,
				}),
			);
		},
		[APP_ORIGIN],
		active,
	);
	return {
		calls,
		channels: () => [...handlers.keys()].sort(),
		call: (channel: Channel, payload: unknown, source?: Sender) => {
			const handler = handlers.get(PROFILE_CHANNELS[channel]);
			if (!handler) throw new Error('Missing profile handler');
			return handler(payload, source);
		},
	};
}

test('DEC-59 profile requests take no paths, files or extra fields', async t => {
	const f = fixture({});
	const refusals: Array<[Channel, unknown]> = [
		['get', {path: '/etc/passwd'}],
		['previewAvatar', {kind: 'image', path: '/tmp/avatar.png'}],
		['previewAvatar', {kind: 'generated', seed: 'x'}],
		['previewAvatar', {kind: 'other'}],
		['discardAvatarPreview', {id: 'not-an-id'}],
		['update', {avatarPreviewId: 'bad'}],
		[
			'update',
			{avatarPreviewId: '79e8dfba-4b8d-444e-b80d-b837872ca746', bytes: 'png'},
		],
		['get', undefined],
		['randomiseAvatar', {seed: 'chosen-seed'}],
		['chooseAvatarImage', {path: '/tmp/avatar.png'}],
		['chooseAvatarImage', {bytes: 'iVBORw0KGgo='}],
		['update', {}],
		['update', {name: 'Ada', avatarImage: true}],
		['update', {name: 'Ada', email: 'ada@example.com'}],
		['update', {name: 42}],
		['update', {name: null}],
		['update', {name: ''}],
		['update', {name: '   '}],
		['update', {name: 'x'.repeat(65)}],
		['update', {name: 'x'.repeat(1_000_000)}],
		['update', {name: 'Ada\nLovelace'}],
		['update', {name: 'Ada\u0007'}],
		['update', {name: 'Ada\uDC00'}],
		['update', {role: 'admin'}],
		['update', {role: 'Engineer'}],
	];
	for (const [channel, payload] of refusals) {
		const result = await f.call(channel, payload);
		t.false(result.ok, `${channel} ${JSON.stringify(payload)}`);
		if (!result.ok) t.is(result.error.code, 'VALIDATION');
	}
	t.deepEqual(f.calls, []);
});

test('DEC-59 profile requests from other origins or frames are denied before the service runs', async t => {
	const f = fixture({});
	for (const source of [
		{url: 'https://example.com/', isMainFrame: true},
		{url: `${APP_ORIGIN}/index.html`, isMainFrame: false},
		{url: undefined, isMainFrame: true},
	]) {
		for (const channel of Object.keys(PROFILE_CHANNELS) as Channel[]) {
			const result = await f.call(
				channel,
				channel === 'update' ? {name: 'Ada'} : {},
				source,
			);
			t.false(result.ok);
			if (!result.ok) t.is(result.error.code, 'DENIED');
		}
	}
	t.deepEqual(f.calls, []);
});
