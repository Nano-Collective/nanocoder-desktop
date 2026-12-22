import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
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

const posix = process.platform !== 'win32';
const storedPng = pngImage(256, 256);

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

test.serial(
	'DATA-04 profile operations write nothing to the console',
	async t => {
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
	},
);
