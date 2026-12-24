import test from 'ava';
import {inspectAvatarImage} from '@/main/profile/avatar-image';
import {jpegHeader, pngHeader} from '@/main/profile/fixtures/images';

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
