import {crc32, inflateSync} from 'node:zlib';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	AVATAR_MAX_SIDE,
	AVATAR_MIN_SIDE,
	AVATAR_STORED_MAX_BYTES,
	AVATAR_STORED_SIDE,
	AVATAR_UPLOAD_MAX_BYTES,
} from '@/shared/profile';

export interface AvatarImageInfo {
	type: 'png' | 'jpeg';
	width: number;
	height: number;
}

export const avatarRefusal = {
	type: () => new IpcFailure('UNSUPPORTED', 'choose a PNG or JPEG image.'),
	size: () => new IpcFailure('LIMIT', 'choose an image of 5 MB or less.'),
	dimensions: () =>
		new IpcFailure(
			'LIMIT',
			'choose an image between 32 and 4,096 pixels on each side.',
		),
	unreadable: () =>
		new IpcFailure(
			'VALIDATION',
			'this image could not be read. choose another PNG or JPEG image.',
		),
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = [0x49, 0x48, 0x44, 0x52];

const viewOf = (bytes: Uint8Array) =>
	new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function isPng(bytes: Uint8Array): boolean {
	return (
		bytes.length >= PNG_SIGNATURE.length &&
		PNG_SIGNATURE.every((value, index) => bytes[index] === value)
	);
}

function pngSize(bytes: Uint8Array): {width: number; height: number} {
	const view = viewOf(bytes);
	if (
		bytes.length < 33 ||
		view.getUint32(8) !== 13 ||
		!IHDR.every((value, index) => bytes[12 + index] === value)
	)
		throw avatarRefusal.unreadable();
	return {width: view.getUint32(16), height: view.getUint32(20)};
}

const isJpeg = (bytes: Uint8Array) =>
	bytes.length >= 3 &&
	bytes[0] === 0xff &&
	bytes[1] === 0xd8 &&
	bytes[2] === 0xff;

// Walks the marker segments to the first frame header, without decoding anything.
function jpegSize(bytes: Uint8Array): {width: number; height: number} {
	const view = viewOf(bytes);
	let offset = 2;
	while (offset < bytes.length) {
		if (bytes[offset] !== 0xff) break;
		while (offset < bytes.length && bytes[offset] === 0xff) offset++;
		if (offset >= bytes.length) break;
		const marker = bytes[offset++];
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
		if (marker === 0xd9 || marker === 0xda) break;
		if (offset + 2 > bytes.length) break;
		const length = view.getUint16(offset);
		if (length < 2 || offset + length > bytes.length) break;
		const isFrame =
			marker >= 0xc0 &&
			marker <= 0xcf &&
			marker !== 0xc4 &&
			marker !== 0xc8 &&
			marker !== 0xcc;
		if (isFrame) {
			if (length < 8) break;
			return {
				height: view.getUint16(offset + 3),
				width: view.getUint16(offset + 5),
			};
		}
		offset += length;
	}
	throw avatarRefusal.unreadable();
}

/** Checks a chosen image's type, byte size and pixel size before it is decoded. */
export function inspectAvatarImage(bytes: Uint8Array): AvatarImageInfo {
	if (bytes.length > AVATAR_UPLOAD_MAX_BYTES) throw avatarRefusal.size();
	let info: AvatarImageInfo;
	if (isPng(bytes)) info = {type: 'png', ...pngSize(bytes)};
	else if (isJpeg(bytes)) info = {type: 'jpeg', ...jpegSize(bytes)};
	else throw avatarRefusal.type();
	const inBounds = (side: number) =>
		side >= AVATAR_MIN_SIDE && side <= AVATAR_MAX_SIDE;
	if (!inBounds(info.width) || !inBounds(info.height))
		throw avatarRefusal.dimensions();
	return info;
}

/** True only for a complete, well-formed 256 pixel square PNG like the one the app writes. */
export function isStoredAvatarPng(bytes: Uint8Array): boolean {
	if (bytes.length > AVATAR_STORED_MAX_BYTES || !isPng(bytes)) return false;
	const view = viewOf(bytes);
	const data: Uint8Array[] = [];
	let header: DataView | undefined;
	let previous = '';
	let ended = false;
	let offset = PNG_SIGNATURE.length;
	while (offset < bytes.length) {
		if (ended || offset + 12 > bytes.length) return false;
		const length = view.getUint32(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) return false;
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		const body = bytes.subarray(offset + 8, offset + 8 + length);
		if (
			!/^[A-Za-z]{4}$/.test(type) ||
			crc32(bytes.subarray(offset + 4, offset + 8 + length)) !==
				view.getUint32(offset + 8 + length)
		)
			return false;
		if (!header) {
			if (type !== 'IHDR' || length !== 13) return false;
			header = viewOf(body);
		} else if (type === 'IDAT') {
			if (data.length > 0 && previous !== 'IDAT') return false;
			data.push(body);
		} else if (type === 'IEND') {
			if (length !== 0 || data.length === 0) return false;
			ended = true;
		} else if (/^[A-Z]/.test(type)) return false;
		previous = type;
		offset = end;
	}
	if (!ended || !header) return false;
	const colourType = header.getUint8(9);
	const channels = colourType === 2 ? 3 : colourType === 6 ? 4 : undefined;
	if (
		header.getUint32(0) !== AVATAR_STORED_SIDE ||
		header.getUint32(4) !== AVATAR_STORED_SIDE ||
		header.getUint8(8) !== 8 ||
		channels === undefined ||
		header.getUint8(10) !== 0 ||
		header.getUint8(11) !== 0 ||
		header.getUint8(12) !== 0
	)
		return false;
	const rowLength = 1 + AVATAR_STORED_SIDE * channels;
	const expected = rowLength * AVATAR_STORED_SIDE;
	let pixels: Buffer;
	try {
		pixels = inflateSync(Buffer.concat(data), {maxOutputLength: expected});
	} catch {
		return false;
	}
	if (pixels.length !== expected) return false;
	for (let row = 0; row < expected; row += rowLength)
		if (pixels[row] > 4) return false;
	return true;
}
