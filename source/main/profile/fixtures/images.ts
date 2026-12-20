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
