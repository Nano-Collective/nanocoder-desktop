import test from 'ava';
import {
	handleRequest,
	IpcFailure,
	type Sender,
} from '@/main/ipc/handle-request';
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

test('DEC-59 every profile channel is registered', t => {
	t.deepEqual(fixture({}).channels(), Object.values(PROFILE_CHANNELS).sort());
});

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

test('DEC-59 profile names are trimmed and roles can be cleared', async t => {
	const f = fixture({});
	for (const payload of [
		{name: '  Ada Lovelace  '},
		{role: 'designer'},
		{role: null},
		{name: 'x'.repeat(64), role: 'other'},
		{name: 'Zoë 🚀'},
	]) {
		t.true((await f.call('update', payload)).ok);
	}
	t.deepEqual(f.calls, [
		{channel: 'update', request: {name: 'Ada Lovelace'}},
		{channel: 'update', request: {role: 'designer'}},
		{channel: 'update', request: {role: null}},
		{channel: 'update', request: {name: 'x'.repeat(64), role: 'other'}},
		{channel: 'update', request: {name: 'Zoë 🚀'}},
	]);
	t.deepEqual(await f.call('get', {}), {ok: true, value: profile});
	t.deepEqual(await f.call('chooseAvatarImage', {}), {ok: true, value: null});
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

test('DEC-59 service refusals pass through and other failures stay generic and unlogged', async t => {
	const logged: unknown[] = [];
	const original = console.error;
	console.error = (...values: unknown[]) => logged.push(values);
	try {
		const f = fixture({
			chooseAvatarImage: async () => {
				throw new IpcFailure('LIMIT', 'choose an image of 5 MB or less.');
			},
			update: async () => {
				throw new Error('SQLITE_FULL while saving Ada Lovelace');
			},
		});
		t.deepEqual(await f.call('chooseAvatarImage', {}), {
			ok: false,
			error: {
				code: 'LIMIT',
				message: 'choose an image of 5 MB or less.',
				retryable: false,
			},
		});
		const failed = await f.call('update', {name: 'Ada Lovelace'});
		t.false(failed.ok);
		if (!failed.ok) {
			t.is(failed.error.code, 'UNAVAILABLE');
			t.false(failed.error.message.includes('Ada'));
		}
		const missing = await fixture().call('get', {});
		t.false(missing.ok);
		if (!missing.ok) t.is(missing.error.code, 'UNAVAILABLE');
	} finally {
		console.error = original;
	}
	t.deepEqual(logged, []);
});
