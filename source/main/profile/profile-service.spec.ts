import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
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
import {jpegHeader, pngHeader} from '@/main/profile/fixtures/images';
import {
	type AvatarCodec,
	createProfileService,
	generatedAvatarSvg,
} from '@/main/profile/profile-service';
import {desktopStoreFactory} from '@/main/store';
import {createNodeSqliteDriver} from '@/main/store/node-sqlite';
import {AVATAR_FILE_NAME, type ProfileRepository} from '@/main/store/profile';
import {AVATAR_UPLOAD_MAX_BYTES} from '@/shared/profile';

const posix = process.platform !== 'win32';
const storedPng = Buffer.from(pngHeader(256, 256));
const storedUrl = `data:image/png;base64,${storedPng.toString('base64')}`;

// Reports the header size, as a real decoder would, and returns a fixed square PNG.
function headerCodec(decoded: number[]): AvatarCodec {
	return {
		squarePng: (bytes, side) => {
			decoded.push(side);
			const {width, height} = inspectAvatarImage(bytes);
			return {width, height, png: storedPng};
		},
	};
}

async function fixture(
	t: ExecutionContext,
	options: {
		pick?: () => Promise<string | null>;
		codec?: AvatarCodec;
		profiles?: (real: ProfileRepository) => ProfileRepository;
	} = {},
) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-profile-service-')),
	);
	t.teardown(() => rmSync(root, {recursive: true, force: true}));
	const store = await desktopStoreFactory.open({
		databasePath: path.join(root, 'desktop.sqlite'),
		driver: createNodeSqliteDriver(),
	});
	t.teardown(() => store.close());
	const directory = path.join(root, 'profile-avatar');
	const picks: Array<string | null> = [];
	const decoded: number[] = [];
	const service = createProfileService({
		profiles: options.profiles?.(store.profile) ?? store.profile,
		directory,
		pickImage: options.pick ?? (async () => picks.shift() ?? null),
		codec: options.codec ?? headerCodec(decoded),
	});
	const image = (name: string, bytes: Uint8Array) => {
		const file = path.join(root, name);
		writeFileSync(file, bytes);
		return file;
	};
	const avatars = () => {
		try {
			return readdirSync(directory).sort();
		} catch {
			return [];
		}
	};
	return {root, store, directory, service, picks, decoded, image, avatars};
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
	const [file, ...others] = f.avatars();
	t.deepEqual(others, []);
	t.regex(file, AVATAR_FILE_NAME);
	t.is(f.store.profile.get().avatarFile, file);
	if (posix) {
		t.is(statSync(f.directory).mode & 0o777, 0o700);
		t.is(statSync(path.join(f.directory, file)).mode & 0o777, 0o600);
	}
	t.deepEqual(await f.service.get(), profile);

	f.picks.push(f.image('second.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	const [replacement, ...rest] = f.avatars();
	t.deepEqual(rest, []);
	t.not(replacement, file);
	t.is(f.store.profile.get().avatarFile, replacement);
});

test('DEC-59 randomise picks a new seed and removes an uploaded image', async t => {
	const f = await fixture(t);
	const seed = f.store.profile.get().avatarSeed;
	f.picks.push(f.image('photo.png', pngHeader(128, 128)));
	await f.service.chooseAvatarImage();
	t.is(f.avatars().length, 1);
	const profile = await f.service.randomiseAvatar();
	t.is(profile.avatar.kind, 'generated');
	const stored = f.store.profile.get();
	t.not(stored.avatarSeed, seed);
	t.is(stored.avatarFile, null);
	t.is(svgOf(profile.avatar.url), generatedAvatarSvg(stored.avatarSeed));
	t.deepEqual(f.avatars(), []);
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
	mkdirSync(path.join(f.root, 'folder.png'));
	const cases: Array<[string, string]> = [
		[f.image('large.png', large), 'LIMIT'],
		[f.image('fake.png', new TextEncoder().encode('GIF89a')), 'UNSUPPORTED'],
		[
			f.image('vector.png', new TextEncoder().encode('<svg onload="x"/>')),
			'UNSUPPORTED',
		],
		[f.image('tiny.png', pngHeader(16, 16)), 'LIMIT'],
		[f.image('wide.jpg', jpegHeader(5000, 64)), 'LIMIT'],
		[path.join(f.root, 'folder.png'), 'UNSUPPORTED'],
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
		() => ({width: 640, height: 480, png: Buffer.from(pngHeader(128, 128))}),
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
		t.is(f.store.profile.get().avatarFile, null);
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

test('DEC-59 a stored avatar that was swapped for a link, a large file or another format falls back to the generated one', async t => {
	const f = await fixture(t);
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	const file = path.join(f.directory, f.avatars()[0]);
	const outside = f.image('outside.png', storedPng);
	const replacements: Array<() => void> = [
		() => writeFileSync(file, jpegHeader(256, 256)),
		() => {
			const large = Buffer.alloc(1024 * 1024 + 1);
			storedPng.copy(large);
			writeFileSync(file, large);
		},
		() => writeFileSync(file, pngHeader(512, 512)),
		() => {},
		...(posix ? [() => symlinkSync(outside, file)] : []),
	];
	for (const replace of replacements) {
		rmSync(file, {force: true});
		replace();
		const profile = await f.service.get();
		t.is(profile.avatar.kind, 'generated');
		t.is(
			svgOf(profile.avatar.url),
			generatedAvatarSvg(f.store.profile.get().avatarSeed),
		);
	}
});

test('DEC-59 an avatar folder replaced by a link is neither read nor written', async t => {
	if (!posix) return t.pass();
	const f = await fixture(t);
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await f.service.chooseAvatarImage();
	const name = f.avatars()[0];
	const elsewhere = path.join(f.root, 'elsewhere');
	mkdirSync(elsewhere);
	writeFileSync(path.join(elsewhere, name), storedPng);
	rmSync(f.directory, {recursive: true});
	symlinkSync(elsewhere, f.directory);
	t.is((await f.service.get()).avatar.kind, 'generated');
	f.picks.push(f.image('next.png', pngHeader(64, 64)));
	await t.throwsAsync(f.service.chooseAvatarImage(), {code: 'UNAVAILABLE'});
	t.deepEqual(readdirSync(elsewhere), [name]);
	t.is(f.store.profile.get().avatarFile, name);
	await f.service.randomiseAvatar();
	t.deepEqual(readdirSync(elsewhere), [name]);
});

test('DEC-59 a written avatar is removed again when the store refuses it', async t => {
	const f = await fixture(t, {
		profiles: real => ({
			get: real.get,
			update: patch => {
				if ('avatarFile' in patch) throw new Error('disk full');
				return real.update(patch);
			},
		}),
	});
	f.picks.push(f.image('photo.png', pngHeader(64, 64)));
	await t.throwsAsync(f.service.chooseAvatarImage(), {message: 'disk full'});
	t.deepEqual(f.avatars(), []);
	t.is(f.store.profile.get().avatarFile, null);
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
