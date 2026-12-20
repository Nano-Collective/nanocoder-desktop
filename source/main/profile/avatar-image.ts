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

/** True only for the square PNG the app itself writes. */
export function isStoredAvatarPng(bytes: Uint8Array): boolean {
	if (bytes.length > AVATAR_STORED_MAX_BYTES || !isPng(bytes)) return false;
	try {
		const {width, height} = pngSize(bytes);
		return width === AVATAR_STORED_SIDE && height === AVATAR_STORED_SIDE;
	} catch {
		return false;
	}
}
