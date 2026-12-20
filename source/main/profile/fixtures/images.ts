import {crc32, deflateSync} from 'node:zlib';

// Headers only: enough for size checks, never decoded.
export function pngHeader(width: number, height: number): Uint8Array {
	const bytes = new Uint8Array(45);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const view = new DataView(bytes.buffer);
	view.setUint32(8, 13);
	bytes.set(new TextEncoder().encode('IHDR'), 12);
	view.setUint32(16, width >>> 0);
	view.setUint32(20, height >>> 0);
	bytes.set([8, 6, 0, 0, 0], 24);
	return bytes;
}

export function jpegHeader(
	width: number,
	height: number,
	frameMarker = 0xc0,
): Uint8Array {
	const app0 = [
		0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
		0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
	];
	const frame = [
		0xff,
		frameMarker,
		0x00,
		0x11,
		0x08,
		(height >> 8) & 0xff,
		height & 0xff,
		(width >> 8) & 0xff,
		width & 0xff,
		0x03,
		...new Array(9).fill(0),
	];
	return new Uint8Array([0xff, 0xd8, ...app0, ...frame, 0xff, 0xd9]);
}
export function pngChunk(type: string, data: Uint8Array = new Uint8Array()) {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

/** A complete, decodable PNG with four coloured quarters. */
export function pngImage(
	width: number,
	height: number,
	{
		channels = 4,
		bitDepth = 8,
		interlace = 0,
		extra = [],
	}: {
		channels?: 3 | 4;
		bitDepth?: number;
		interlace?: number;
		extra?: Buffer[];
	} = {},
): Buffer {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([bitDepth, channels === 4 ? 6 : 2, 0, 0, interlace], 8);
	const colours = [
		[0x4f, 0x7c, 0xe8, 0xff],
		[0xe8, 0x9a, 0x4f, 0xff],
		[0x5f, 0xc8, 0x8f, 0xff],
		[0xd8, 0x5f, 0x8a, 0xff],
	];
	const rows = Array.from({length: height}, (_, y) => {
		const row = Buffer.alloc(1 + width * channels);
		for (let x = 0; x < width; x++) {
			const colour =
				colours[(y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1)];
			row.set(colour.slice(0, channels), 1 + x * channels);
		}
		return row;
	});
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pngChunk('IHDR', header),
		...extra,
		pngChunk('IDAT', deflateSync(Buffer.concat(rows))),
		pngChunk('IEND'),
	]);
}
