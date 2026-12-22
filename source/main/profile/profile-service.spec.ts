import {execFileSync} from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {inspectAvatarImage} from '@/main/profile/avatar-image';
import {jpegHeader, pngHeader, pngImage} from '@/main/profile/fixtures/images';
import {
	AVATAR_FILE,
	type AvatarCodec,
	createProfileService,
	generatedAvatarSvg,
} from '@/main/profile/profile-service';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import type {ProfileRepository} from '@/main/store/profile';
import {AVATAR_UPLOAD_MAX_BYTES} from '@/shared/profile';

const posix = process.platform !== 'win32';
const storedPng = pngImage(256, 256);
const otherPng = pngImage(256, 256, {channels: 3});
const storedUrl = `data:image/png;base64,${storedPng.toString('base64')}`;

// Reports the header size, as a real decoder would, and returns a valid square PNG.
function headerCodec(decoded: number[], outputs: Buffer[]): AvatarCodec {
	return {
		squarePng: (bytes, side) => {
			decoded.push(side);
			const {width, height} = inspectAvatarImage(bytes);
			return {width, height, png: outputs.shift() ?? storedPng};
		},
	};
}

async function fixture(
	t: ExecutionContext,
	options: {
		pick?: () => Promise<string | null>;
		codec?: AvatarCodec;
		profiles?: (real: ProfileRepository) => ProfileRepository;
		seeds?: string[];
	} = {},
) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-profile-service-')),
	);
	t.teardown(() => rmSync(root, {recursive: true, force: true}));
	mkdirSync(path.join(root, 'images'));
	const store = await desktopStoreFactory.open({
		databasePath: path.join(root, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	t.teardown(() => store.close());
	const picks: Array<string | null> = [];
	const decoded: number[] = [];
	const outputs: Buffer[] = [];
	const seeds = options.seeds;
	const service = createProfileService({
		profiles: options.profiles?.(store.profile) ?? store.profile,
		folder: root,
		pickImage: options.pick ?? (async () => picks.shift() ?? null),
		codec: options.codec ?? headerCodec(decoded, outputs),
		...(seeds && {newSeed: () => seeds.shift() ?? 'f'.repeat(32)}),
	});
	const image = (name: string, bytes: Uint8Array) => {
		const file = path.join(root, 'images', name);
		writeFileSync(file, bytes);
		return file;
	};
	const avatars = () =>
		readdirSync(root)
			.filter(name => name.startsWith('profile-avatar'))
			.sort();
	return {
		root,
		store,
		file: path.join(root, AVATAR_FILE),
		service,
		picks,
		decoded,
		outputs,
		image,
		avatars,
	};
}

const svgOf = (url: string) =>
	Buffer.from(url.slice(url.indexOf(',') + 1), 'base64').toString();

test('DEC-60 the default avatar is a square pixel-emotes image made from the stored seed', async t => {
	const f = await fixture(t);
	const profile = await f.service.get();
	t.deepEqual(
		{...profile, avatar: {...profile.avatar, url: ''}},
		{name: null, role: null, avatar: {kind: 'generated', url: ''}},
	);
	t.true(profile.avatar.url.startsWith('data:image/svg+xml;base64,'));
	const svg = svgOf(profile.avatar.url);
	t.is(svg, generatedAvatarSvg(f.store.profile.get().avatarSeed));
	t.regex(svg, /^<svg [^>]*viewBox="0 0 16 16"[^>]*>/);
	t.regex(
		svg,
		/<rect x="0" y="0" width="16" height="16" fill="#[0-9a-f]{6}"\/>/,
	);
	t.notRegex(svg, /<circle|clip-?path|<script|<image|href=|url\(/i);
	t.deepEqual(await f.service.get(), profile);
	const seed = '0123456789abcdef0123456789abcdef';
	t.is(generatedAvatarSvg(seed), generatedAvatarSvg(seed));
	t.not(generatedAvatarSvg(seed), generatedAvatarSvg('f'.repeat(32)));
});

test('DEC-59 name and role changes return the whole profile', async t => {
	const f = await fixture(t);
	const before = await f.service.get();
	const saved = await f.service.update({name: 'Ada', role: 'researcher'});
	t.deepEqual(saved, {...before, name: 'Ada', role: 'researcher'});
	t.deepEqual(await f.service.update({role: null}), {...saved, role: null});
	t.deepEqual(await f.service.get(), {...saved, role: null});
});

test('DEC-59 a chosen image is kept as a private 256 pixel square PNG and returned as a data URL', async t => {
	const f = await fixture(t);
	f.picks.push(f.image('photo.jpg', jpegHeader(640, 480)));
	const profile = await f.service.chooseAvatarImage();
	t.deepEqual(profile?.avatar, {kind: 'image', url: storedUrl});
	t.deepEqual(f.decoded, [256]);
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.true(readFileSync(f.file).equals(storedPng));
	t.true(f.store.profile.get().avatarImage);
	if (posix) t.is(statSync(f.file).mode & 0o777, 0o600);
	t.deepEqual(await f.service.get(), profile);

	// A chosen link is read from the file it names.
	const linked = path.join(f.root, 'images', 'linked.png');
	symlinkSync(f.image('second.png', pngHeader(64, 64)), linked);
	f.outputs.push(otherPng);
	f.picks.push(linked);
	const replaced = await f.service.chooseAvatarImage();
	t.is(replaced?.avatar.kind, 'image');
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.true(readFileSync(f.file).equals(otherPng));
});

test('DEC-59 randomise picks a new seed and removes an uploaded image', async t => {
	const f = await fixture(t);
	const seed = f.store.profile.get().avatarSeed;
	f.picks.push(f.image('photo.png', pngHeader(128, 128)));
	await f.service.chooseAvatarImage();
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	const profile = await f.service.randomiseAvatar();
	t.is(profile.avatar.kind, 'generated');
	const stored = f.store.profile.get();
	t.not(stored.avatarSeed, seed);
	t.false(stored.avatarImage);
	t.is(svgOf(profile.avatar.url), generatedAvatarSvg(stored.avatarSeed));
	t.deepEqual(f.avatars(), []);
});

test('DEC-60 randomise never shows the same artwork again', async t => {
	const same = ['4'.repeat(32), '6'.repeat(32)];
	t.is(generatedAvatarSvg(same[0]), generatedAvatarSvg(same[1]));
	t.not(generatedAvatarSvg(same[0]), generatedAvatarSvg('f'.repeat(32)));
	const f = await fixture(t, {seeds: [same[1], same[0], 'f'.repeat(32)]});
	f.store.profile.update({avatarSeed: same[0]});
	const profile = await f.service.randomiseAvatar();
	t.is(f.store.profile.get().avatarSeed, 'f'.repeat(32));
	t.is(svgOf(profile.avatar.url), generatedAvatarSvg('f'.repeat(32)));
});

test('DEC-59 an upload overtaken by a later randomise does not replace it', async t => {
	const f = await fixture(t);
	f.picks.push(f.image('photo.png', pngHeader(128, 128)));
	const upload = f.service.chooseAvatarImage();
	const randomised = await f.service.randomiseAvatar();
	t.deepEqual(await upload, randomised);
	t.deepEqual(await f.service.get(), randomised);
	t.false(f.store.profile.get().avatarImage);
	t.deepEqual(f.avatars(), []);

	f.picks.push(f.image('next.png', pngHeader(128, 128)));
	t.is((await f.service.chooseAvatarImage())?.avatar.kind, 'image');
});

test('DEC-59 a cancelled picker changes nothing', async t => {
	const f = await fixture(t);
	const before = f.store.profile.get();
	t.is(await f.service.chooseAvatarImage(), null);
	t.deepEqual(f.store.profile.get(), before);
	t.deepEqual(f.avatars(), []);
});

test('DEC-59 chosen files that are too large, not PNG or JPEG, outside the size bounds or unreadable are refused before decoding', async t => {
	const f = await fixture(t);
	const before = f.store.profile.get();
	const large = new Uint8Array(AVATAR_UPLOAD_MAX_BYTES + 1);
	large.set(pngHeader(64, 64));
	const folder = path.join(f.root, 'images', 'folder.png');
	mkdirSync(folder);
	const pipe = path.join(f.root, 'images', 'pipe.png');
	if (posix) execFileSync('mkfifo', [pipe]);
	const cases: Array<[string, string]> = [
		[f.image('large.png', large), 'LIMIT'],
		[f.image('fake.png', new TextEncoder().encode('GIF89a')), 'UNSUPPORTED'],
		[
			f.image('vector.png', new TextEncoder().encode('<svg onload="x"/>')),
			'UNSUPPORTED',
		],
		[f.image('tiny.png', pngHeader(16, 16)), 'LIMIT'],
		[f.image('wide.jpg', jpegHeader(5000, 64)), 'LIMIT'],
		[folder, 'UNSUPPORTED'],
		...(posix ? ([[pipe, 'UNSUPPORTED']] as Array<[string, string]>) : []),
		[path.join(f.root, 'missing.png'), 'VALIDATION'],
		['photo.png', 'VALIDATION'],
		['', 'VALIDATION'],
	];
	for (const [file, code] of cases) {
		f.picks.push(file);
		const error = await t.throwsAsync(f.service.chooseAvatarImage(), {code});
		t.false(error?.message.includes(f.root), file);
	}
	t.deepEqual(f.decoded, []);
	t.deepEqual(f.store.profile.get(), before);
	t.deepEqual(f.avatars(), []);
});

test('DEC-59 an image the decoder rejects or reads differently from its header is refused', async t => {
	const outputs: Array<() => ReturnType<AvatarCodec['squarePng']>> = [
		() => {
			throw new Error('decode failed');
		},
		() => ({width: 100, height: 100, png: storedPng}),
		() => ({width: 640, height: 480, png: pngImage(128, 128)}),
		() => ({width: 640, height: 480, png: Buffer.from(pngHeader(256, 256))}),
		() => ({width: 640, height: 480, png: Buffer.from(jpegHeader(256, 256))}),
		() => {
			const large = Buffer.alloc(1024 * 1024 + 1);
			storedPng.copy(large);
			return {width: 640, height: 480, png: large};
		},
	];
	for (const output of outputs) {
		const f = await fixture(t, {codec: {squarePng: output}});
		f.picks.push(f.image('photo.png', pngHeader(640, 480)));
		await t.throwsAsync(f.service.chooseAvatarImage(), {
			code: 'VALIDATION',
			message:
				'this image could not be read. choose another PNG or JPEG image.',
		});
		t.false(f.store.profile.get().avatarImage);
		t.deepEqual(f.avatars(), []);
	}
	const rotated = await fixture(t, {
		codec: {squarePng: () => ({width: 480, height: 640, png: storedPng})},
	});
	rotated.picks.push(rotated.image('photo.jpg', jpegHeader(640, 480)));
	t.is((await rotated.service.chooseAvatarImage())?.avatar.kind, 'image');
});

test('DEC-59 only one image picker opens at a time', async t => {
	let release: (file: string | null) => void = () => {};
	let opened = 0;
	const f = await fixture(t, {
		pick: () => {
			opened++;
			return new Promise(resolve => {
				release = resolve;
			});
		},
	});
	const first = f.service.chooseAvatarImage();
	await t.throwsAsync(f.service.chooseAvatarImage(), {code: 'BUSY'});
	t.is(opened, 1);
	release(null);
	t.is(await first, null);
	const again = f.service.chooseAvatarImage();
	t.is(opened, 2);
	release(null);
	t.is(await again, null);
});

test('DEC-59 a stored avatar that is a link, shared, readable by others, damaged or another format falls back to the generated one', async t => {
	const f = await fixture(t);
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	const outside = path.join(f.root, 'images', 'outside.png');
	writeFileSync(outside, storedPng, {mode: 0o600});
	const write = (bytes: Uint8Array) =>
		writeFileSync(f.file, bytes, {mode: 0o600});
	const replacements: Array<[string, () => void]> = [
		['jpeg', () => write(jpegHeader(256, 256))],
		[
			'over 1 MB',
			() => {
				const large = Buffer.alloc(1024 * 1024 + 1);
				storedPng.copy(large);
				write(large);
			},
		],
		['wrong size', () => write(pngImage(512, 512))],
		['header only', () => write(pngHeader(256, 256))],
		['truncated', () => write(storedPng.subarray(0, storedPng.length - 1))],
		['trailing data', () => write(Buffer.concat([storedPng, Buffer.of(0)]))],
		['missing', () => {}],
		...(posix
			? ([
					['link', () => symlinkSync(outside, f.file)],
					['hard link', () => linkSync(outside, f.file)],
					[
						'readable by others',
						() => {
							write(storedPng);
							chmodSync(f.file, 0o644);
						},
					],
					['pipe', () => execFileSync('mkfifo', [f.file])],
				] as Array<[string, () => void]>)
			: []),
	];
	for (const [label, replace] of replacements) {
		rmSync(f.file, {force: true});
		replace();
		const profile = await f.service.get();
		t.is(profile.avatar.kind, 'generated', label);
		t.is(
			svgOf(profile.avatar.url),
			generatedAvatarSvg(f.store.profile.get().avatarSeed),
		);
	}
	rmSync(f.file, {force: true});
	write(storedPng);
	t.is((await f.service.get()).avatar.kind, 'image');
});

test('DEC-59 a link in place of the avatar is replaced or removed, never followed', async t => {
	if (!posix) return t.pass();
	const f = await fixture(t);
	const outside = path.join(f.root, 'images', 'outside.png');
	writeFileSync(outside, 'not the avatar');
	symlinkSync(outside, f.file);
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	t.is((await f.service.chooseAvatarImage())?.avatar.kind, 'image');
	t.is(readFileSync(outside, 'utf8'), 'not the avatar');
	t.true(readFileSync(f.file).equals(storedPng));

	rmSync(f.file);
	symlinkSync(outside, f.file);
	await f.service.randomiseAvatar();
	t.deepEqual(f.avatars(), []);
	t.is(readFileSync(outside, 'utf8'), 'not the avatar');
});

test('DEC-59 replacing an uploaded avatar needs no store change, so a store failure cannot report it lost', async t => {
	let marked = 0;
	const f = await fixture(t, {
		profiles: real => ({
			get: real.get,
			update: patch => {
				if ('avatarImage' in patch && marked++ > 0)
					throw new Error('disk full');
				return real.update(patch);
			},
		}),
	});
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	t.is((await f.service.chooseAvatarImage())?.avatar.kind, 'image');
	f.outputs.push(otherPng);
	f.picks.push(f.image('second.png', pngHeader(64, 64)));
	const replaced = await f.service.chooseAvatarImage();
	t.deepEqual(replaced?.avatar, {
		kind: 'image',
		url: `data:image/png;base64,${otherPng.toString('base64')}`,
	});
	t.true(readFileSync(f.file).equals(otherPng));
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.true(f.store.profile.get().avatarImage);
});

test('DEC-59 randomise keeps the uploaded image in use when the file cannot be removed', async t => {
	if (!posix || process.getuid?.() === 0) return t.pass();
	const f = await fixture(t);
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	const before = f.store.profile.get();
	chmodSync(f.root, 0o500);
	try {
		await t.throwsAsync(f.service.randomiseAvatar(), {
			message: 'your uploaded image could not be removed. try again.',
		});
	} finally {
		chmodSync(f.root, 0o700);
	}
	t.deepEqual(f.store.profile.get(), before);
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.is((await f.service.get()).avatar.kind, 'image');
	t.is((await f.service.randomiseAvatar()).avatar.kind, 'generated');
	t.deepEqual(f.avatars(), []);
	t.false(f.store.profile.get().avatarImage);
});

test('DEC-59 randomise keeps the uploaded image when the store refuses the new seed', async t => {
	const f = await fixture(t, {
		profiles: real => ({
			get: real.get,
			update: patch => {
				if ('avatarSeed' in patch) throw new Error('disk full');
				return real.update(patch);
			},
		}),
	});
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	const uploaded = await f.service.chooseAvatarImage();
	await t.throwsAsync(f.service.randomiseAvatar(), {message: 'disk full'});
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.true(readFileSync(f.file).equals(storedPng));
	t.true(f.store.profile.get().avatarImage);
	t.deepEqual(await f.service.get(), uploaded);
});

test('DEC-59 an upload asked for after a randomise is kept even when the randomise finishes first', async t => {
	const files: string[] = [];
	let picked: Promise<unknown> = Promise.resolve();
	const f = await fixture(t, {
		pick: async () => {
			await picked;
			return files.shift() ?? null;
		},
	});
	files.push(f.image('photo.png', pngHeader(64, 64)));
	const randomised = f.service.randomiseAvatar();
	picked = randomised;
	const upload = f.service.chooseAvatarImage();
	t.is((await randomised).avatar.kind, 'generated');
	t.is((await upload)?.avatar.kind, 'image');
	t.true(f.store.profile.get().avatarImage);
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.is((await f.service.get()).avatar.kind, 'image');
});

test('DEC-59 partial avatars left by an interrupted save are removed at start and by randomise', async t => {
	const f = await fixture(t);
	const leftover = (id: string) =>
		path.join(f.root, `profile-avatar-${id}.partial`);
	writeFileSync(leftover('0b5f7a52-9c1e-4d7a-8f3b-2a6c1d9e4f70'), 'photo');
	await f.service.randomiseAvatar();
	t.deepEqual(f.avatars(), []);

	writeFileSync(leftover('1c6a8b63-0d2f-4e8b-9a4c-3b7d2e0f5a81'), 'photo');
	const restarted = createProfileService({
		profiles: f.store.profile,
		folder: f.root,
		pickImage: async () => null,
		codec: headerCodec([], []),
	});
	t.is((await restarted.get()).avatar.kind, 'generated');
	t.deepEqual(f.avatars(), []);
});

test('DEC-59 at start the avatar file is matched to the store, so an interrupted change neither loses nor keeps a photo', async t => {
	const f = await fixture(t);
	const restart = () =>
		createProfileService({
			profiles: f.store.profile,
			folder: f.root,
			pickImage: async () => null,
			codec: headerCodec([], []),
		});
	await f.service.get();
	// Stopped after a first upload was put in place, before the store marked it.
	writeFileSync(f.file, storedPng, {mode: 0o600});
	t.is((await restart().get()).avatar.kind, 'generated');
	t.deepEqual(f.avatars(), []);

	// Stopped during randomise, before the store changed: the image stays in use.
	writeFileSync(f.file, storedPng, {mode: 0o600});
	f.store.profile.update({avatarImage: true});
	t.is((await restart().get()).avatar.kind, 'image');
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
});

test('DEC-59 randomise removes the uploaded image without listing the folder', async t => {
	if (!posix || process.getuid?.() === 0) return t.pass();
	const f = await fixture(t);
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	chmodSync(f.root, 0o300);
	let kind: string;
	try {
		kind = (await f.service.randomiseAvatar()).avatar.kind;
	} finally {
		chmodSync(f.root, 0o700);
	}
	t.is(kind, 'generated');
	t.deepEqual(f.avatars(), []);
	t.false(f.store.profile.get().avatarImage);
});

test('DEC-59 a written avatar is removed again when the store refuses it', async t => {
	const f = await fixture(t, {
		profiles: real => ({
			get: real.get,
			update: patch => {
				if ('avatarImage' in patch) throw new Error('disk full');
				return real.update(patch);
			},
		}),
	});
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await t.throwsAsync(f.service.chooseAvatarImage(), {message: 'disk full'});
	t.deepEqual(f.avatars(), []);
	t.false(f.store.profile.get().avatarImage);
});

test('DEC-59 partial avatars left by an interrupted save are removed, and nothing else', async t => {
	const f = await fixture(t);
	const leftover =
		'profile-avatar-0b5f7a52-9c1e-4d7a-8f3b-2a6c1d9e4f70.partial';
	const kept = ['profile-avatar-notes.partial', 'other.partial'];
	for (const name of [leftover, ...kept])
		writeFileSync(path.join(f.root, name), 'x');
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	const names = readdirSync(f.root);
	t.false(names.includes(leftover));
	for (const name of kept) t.true(names.includes(name), name);
	t.deepEqual(
		f.avatars(),
		[AVATAR_FILE, 'profile-avatar-notes.partial'].sort(),
	);
});

test('DATA-04 profile operations write nothing to the console', async t => {
	const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
	const written: unknown[] = [];
	const original = methods.map(method => console[method]);
	for (const method of methods)
		console[method] = (...values: unknown[]) => written.push(values);
	try {
		const f = await fixture(t, {
			codec: {
				squarePng: () => {
					throw new Error('decode failed');
				},
			},
		});
		await f.service.update({name: 'Ada Lovelace', role: 'engineer'});
		f.picks.push(f.image('ada-lovelace.png', pngHeader(64, 64)));
		await t.throwsAsync(f.service.chooseAvatarImage());
		f.picks.push(path.join(f.root, 'missing.png'));
		await t.throwsAsync(f.service.chooseAvatarImage());
		await f.service.randomiseAvatar();
		await f.service.get();
	} finally {
		methods.forEach((method, index) => {
			console[method] = original[index];
		});
	}
	t.deepEqual(written, []);
});

test('DEC-59 previewing an avatar never changes the saved profile until an explicit update', async t => {
	const f = await fixture(t);
	const before = await f.service.get();
	const draft = await f.service.previewAvatar('generated');
	t.truthy(draft);
	if (!draft) return;
	t.not(draft.avatar.url, before.avatar.url);
	t.deepEqual(await f.service.get(), before);
	f.picks.push(f.image('preview.png', storedPng));
	const next = await f.service.previewAvatar('image');
	if (!next) return t.fail('missing image preview');
	t.is(next.avatar.url, storedUrl);
	t.deepEqual(f.avatars(), []);
	t.deepEqual(await f.service.get(), before);
	await t.throwsAsync(
		f.service.update({name: 'Lost', avatarPreviewId: draft.id}),
	);
	await f.service.discardAvatarPreview(draft.id);
	const saved = await f.service.update({
		name: 'Ada',
		role: 'designer',
		avatarPreviewId: next.id,
	});
	t.deepEqual(saved, {name: 'Ada', role: 'designer', avatar: next.avatar});
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	await t.throwsAsync(f.service.update({avatarPreviewId: next.id}));
	const discarded = await f.service.previewAvatar('generated');
	if (!discarded) return t.fail('missing generated preview');
	await f.service.discardAvatarPreview(discarded.id);
	await t.throwsAsync(f.service.update({avatarPreviewId: discarded.id}));
	t.deepEqual(await f.service.get(), saved);
	const fresh = await f.service.previewAvatar('generated');
	if (!fresh) return t.fail('missing generated preview');
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	const updated = await f.service.update({
		role: null,
		avatarPreviewId: fresh.id,
	});
	t.deepEqual(updated, {name: 'Ada', role: null, avatar: fresh.avatar});
	t.deepEqual(f.avatars(), []);
});

test('DEC-59 an open image preview allows reads and cannot replace a later preview', async t => {
	let release: (file: string) => void = () => {};
	const f = await fixture(t, {
		pick: () =>
			new Promise(resolve => {
				release = resolve;
			}),
	});
	const before = await f.service.get();
	const pending = f.service.previewAvatar('image');
	const read = await Promise.race([
		f.service.get(),
		new Promise<null>(resolve => setImmediate(() => resolve(null))),
	]);
	const latest = f.service.previewAvatar('generated');
	release(f.image('photo.png', storedPng));
	t.deepEqual(read, before);
	t.is(await pending, null);
	const draft = await latest;
	if (!draft) return t.fail('missing generated preview');
	const saved = await f.service.update({avatarPreviewId: draft.id});
	t.deepEqual(saved.avatar, draft.avatar);
	t.deepEqual(f.avatars(), []);
});

test('DEC-59 an avatar saved elsewhere invalidates an older preview before saving any fields', async t => {
	const f = await fixture(t);
	const draft = await f.service.previewAvatar('generated');
	if (!draft) return t.fail('missing generated preview');
	const saved = await f.service.randomiseAvatar();
	await t.throwsAsync(
		f.service.update({name: 'Stale', avatarPreviewId: draft.id}),
		{code: 'UNAVAILABLE'},
	);
	t.deepEqual(await f.service.get(), saved);
});

test('DEC-59 a restart just after the fields commit finishes the same avatar replacement', async t => {
	const f = await fixture(t, {
		profiles: real => ({
			get: real.get,
			update: patch => {
				const stored = real.update(patch);
				if (patch.name) {
					mkdirSync(recovery);
					for (const file of f.avatars())
						copyFileSync(path.join(f.root, file), path.join(recovery, file));
				}
				return stored;
			},
		}),
	});
	const recovery = path.join(f.root, 'interrupted');
	f.picks.push(
		f.image('first.png', storedPng),
		f.image('second.png', otherPng),
	);
	await f.service.chooseAvatarImage();
	f.outputs.push(otherPng);
	const draft = await f.service.previewAvatar('image');
	if (!draft) return t.fail('missing upload');
	const saved = await f.service.update({
		name: 'Grace',
		avatarPreviewId: draft.id,
	});
	const restarted = createProfileService({
		profiles: f.store.profile,
		folder: recovery,
		pickImage: async () => null,
		codec: headerCodec([], []),
	});
	t.deepEqual(await restarted.get(), saved);
	t.deepEqual(readdirSync(recovery), [AVATAR_FILE]);
});

test('DEC-59 recovery rejects a linked avatar even when its staged name matches', async t => {
	if (!posix) return t.pass();
	const f = await fixture(t);
	f.picks.push(f.image('first.png', storedPng));
	const saved = await f.service.chooseAvatarImage();
	const {avatarSeed} = f.store.profile.get();
	const other = f.image('other.png', otherPng);
	chmodSync(other, 0o600);
	symlinkSync(other, path.join(f.root, `profile-avatar-${avatarSeed}.partial`));
	const restarted = createProfileService({
		profiles: f.store.profile,
		folder: f.root,
		pickImage: async () => null,
		codec: headerCodec([], []),
	});
	t.deepEqual(await restarted.get(), saved);
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	t.deepEqual(readFileSync(other), otherPng);
});

test('DEC-59 a refused profile update preserves an uploaded photo and leaves the draft available for retry', async t => {
	let refuse = true;
	const f = await fixture(t, {
		profiles: real => ({
			get: real.get,
			update: patch => {
				if (refuse && patch.name) throw new Error('disk full');
				return real.update(patch);
			},
		}),
	});
	f.picks.push(
		f.image('first.png', storedPng),
		f.image('second.png', otherPng),
	);
	const before = await f.service.chooseAvatarImage();
	f.outputs.push(otherPng);
	const draft = await f.service.previewAvatar('image');
	if (!draft) return t.fail('missing upload');
	const patch = {
		name: 'Grace',
		role: 'other',
		avatarPreviewId: draft.id,
	} as const;
	await t.throwsAsync(f.service.update(patch), {message: 'disk full'});
	t.deepEqual(await f.service.get(), before);
	t.true(readFileSync(f.file).equals(storedPng));
	t.deepEqual(f.avatars(), [AVATAR_FILE]);
	refuse = false;
	t.deepEqual(await f.service.update(patch), {
		name: 'Grace',
		role: 'other',
		avatar: draft.avatar,
	});
	t.true(readFileSync(f.file).equals(otherPng));
});
