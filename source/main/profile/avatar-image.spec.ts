import test from 'ava';
import {
	inspectAvatarImage,
	isStoredAvatarPng,
} from '@/main/profile/avatar-image';
import {jpegHeader, pngHeader} from '@/main/profile/fixtures/images';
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

test('DEC-59 only a 256 pixel square PNG counts as a stored avatar', t => {
	t.true(isStoredAvatarPng(pngHeader(256, 256)));
	t.false(isStoredAvatarPng(pngHeader(255, 256)));
	t.false(isStoredAvatarPng(pngHeader(512, 512)));
	t.false(isStoredAvatarPng(jpegHeader(256, 256)));
	t.false(isStoredAvatarPng(new Uint8Array()));
	const large = new Uint8Array(1024 * 1024 + 1);
	large.set(pngHeader(256, 256));
	t.false(isStoredAvatarPng(large));
});
