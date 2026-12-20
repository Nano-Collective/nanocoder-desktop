import {deflateSync} from 'node:zlib';
import test from 'ava';
import {
	inspectAvatarImage,
	isStoredAvatarPng,
} from '@/main/profile/avatar-image';
import {
	jpegHeader,
	pngChunk,
	pngHeader,
	pngImage,
} from '@/main/profile/fixtures/images';
import {AVATAR_UPLOAD_MAX_BYTES} from '@/shared/profile';

test('DEC-59 PNG and JPEG sizes are read from their headers', t => {
	t.deepEqual(inspectAvatarImage(pngHeader(640, 480)), {
		type: 'png',
		width: 640,
		height: 480,
	});
	t.deepEqual(inspectAvatarImage(jpegHeader(300, 200)), {
		type: 'jpeg',
		width: 300,
		height: 200,
	});
	t.deepEqual(inspectAvatarImage(jpegHeader(48, 4096, 0xc2)), {
		type: 'jpeg',
		width: 48,
		height: 4096,
	});
});

test('DEC-59 avatar uploads refuse other formats before anything decodes them', t => {
	const text = (value: string) => new TextEncoder().encode(value);
	for (const bytes of [
		new Uint8Array(),
		text('GIF89a\u0040\u0000\u0040\u0000'),
		text('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>'),
		text('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '),
		text('BM'),
		new Uint8Array([0xff, 0xd8]),
	]) {
		t.throws(() => inspectAvatarImage(bytes), {
			code: 'UNSUPPORTED',
			message: 'choose a PNG or JPEG image.',
		});
	}
});

test('DEC-59 avatar uploads refuse broken headers as unreadable', t => {
	const png = pngHeader(64, 64);
	const wrongChunk = pngHeader(64, 64);
	wrongChunk.set(new TextEncoder().encode('IDAT'), 12);
	const noFrame = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
	const scanFirst = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08]);
	const pastEnd = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x40, 0x00, 1, 2]);
	const shortSegment = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);
	const tables = jpegHeader(64, 64, 0xc4);
	for (const bytes of [
		png.subarray(0, 20),
		wrongChunk,
		noFrame,
		scanFirst,
		pastEnd,
		shortSegment,
		tables,
	]) {
		t.throws(() => inspectAvatarImage(bytes), {
			code: 'VALIDATION',
			message:
				'this image could not be read. choose another PNG or JPEG image.',
		});
	}
});

test('DEC-59 avatar uploads refuse images outside 32 to 4,096 pixels a side or over 5 MB', t => {
	for (const [width, height] of [
		[0, 64],
		[31, 64],
		[64, 31],
		[4097, 64],
		[64, 4097],
		[2 ** 31, 2 ** 31],
	]) {
		for (const bytes of [
			pngHeader(width, height),
			...(width < 65_536 && height < 65_536 ? [jpegHeader(width, height)] : []),
		]) {
			t.throws(() => inspectAvatarImage(bytes), {
				code: 'LIMIT',
				message: 'choose an image between 32 and 4,096 pixels on each side.',
			});
		}
	}
	for (const [width, height] of [
		[32, 32],
		[4096, 4096],
	]) {
		t.is(inspectAvatarImage(pngHeader(width, height)).width, width);
	}
	const large = new Uint8Array(AVATAR_UPLOAD_MAX_BYTES + 1);
	large.set(pngHeader(64, 64));
	t.throws(() => inspectAvatarImage(large), {
		code: 'LIMIT',
		message: 'choose an image of 5 MB or less.',
	});
	const atLimit = new Uint8Array(AVATAR_UPLOAD_MAX_BYTES);
	atLimit.set(pngHeader(64, 64));
	t.is(inspectAvatarImage(atLimit).type, 'png');
});

test('DEC-59 only a complete, well-formed 256 pixel square PNG counts as a stored avatar', t => {
	const png = pngImage(256, 256);
	t.true(isStoredAvatarPng(png));
	t.true(isStoredAvatarPng(pngImage(256, 256, {channels: 3})));
	t.true(
		isStoredAvatarPng(
			pngImage(256, 256, {extra: [pngChunk('sRGB', Uint8Array.of(0))]}),
		),
	);

	const header = (height: number) => {
		const bytes = Buffer.alloc(13);
		bytes.writeUInt32BE(256, 0);
		bytes.writeUInt32BE(height, 4);
		bytes.set([8, 6, 0, 0, 0], 8);
		return bytes;
	};
	const build = (...chunks: Buffer[]) =>
		Buffer.concat([png.subarray(0, 8), ...chunks]);
	const rows = (filter: number, count = 256) =>
		Buffer.concat(
			Array.from({length: count}, () => {
				const row = Buffer.alloc(1 + 256 * 4);
				row[0] = filter;
				return row;
			}),
		);
	const badCrc = Buffer.from(png);
	badCrc[badCrc.length - 20] ^= 0xff;
	const large = new Uint8Array(1024 * 1024 + 1);
	large.set(png);
	for (const [label, bytes] of [
		['header only', pngHeader(256, 256)],
		['truncated', png.subarray(0, png.length - 1)],
		['no end chunk', png.subarray(0, png.length - 12)],
		['trailing byte', Buffer.concat([png, Buffer.of(0)])],
		['chunk after end', Buffer.concat([png, pngChunk('tEXt', Buffer.of(1))])],
		['bad checksum', badCrc],
		['too narrow', pngImage(255, 256)],
		['too large', pngImage(512, 512)],
		['16 bit', pngImage(256, 256, {bitDepth: 16})],
		['interlaced', pngImage(256, 256, {interlace: 1})],
		[
			'palette',
			pngImage(256, 256, {extra: [pngChunk('PLTE', Buffer.alloc(3))]}),
		],
		[
			'split image data',
			build(
				pngChunk('IHDR', header(256)),
				pngChunk('IDAT', deflateSync(rows(0, 128))),
				pngChunk('tEXt', Buffer.of(1)),
				pngChunk('IDAT', deflateSync(rows(0, 128))),
				pngChunk('IEND'),
			),
		],
		[
			'short image data',
			build(
				pngChunk('IHDR', header(256)),
				pngChunk('IDAT', deflateSync(rows(0, 255))),
				pngChunk('IEND'),
			),
		],
		[
			'long image data',
			build(
				pngChunk('IHDR', header(256)),
				pngChunk('IDAT', deflateSync(rows(0, 257))),
				pngChunk('IEND'),
			),
		],
		[
			'unknown row filter',
			build(
				pngChunk('IHDR', header(256)),
				pngChunk('IDAT', deflateSync(rows(9))),
				pngChunk('IEND'),
			),
		],
		[
			'not compressed',
			build(
				pngChunk('IHDR', header(256)),
				pngChunk('IDAT', rows(0)),
				pngChunk('IEND'),
			),
		],
		['jpeg', jpegHeader(256, 256)],
		['empty', new Uint8Array()],
		['over 1 MB', large],
	] as const) {
		t.false(isStoredAvatarPng(bytes), label);
	}
});
