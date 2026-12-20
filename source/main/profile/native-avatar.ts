import path from 'node:path';
import {
	app,
	BrowserWindow,
	dialog,
	nativeImage,
	type OpenDialogOptions,
} from 'electron';
import type {AvatarCodec} from '@/main/profile/profile-service';

export function avatarDirectory(): string {
	return path.join(app.getPath('userData'), 'profile-avatar');
}

// Looked up at call time, so end-to-end tests can stand in for the native picker.
export async function pickAvatarImage(): Promise<string | null> {
	const options: OpenDialogOptions = {
		title: 'Choose a profile image',
		properties: ['openFile'],
		filters: [{name: 'Images', extensions: ['png', 'jpg', 'jpeg']}],
	};
	const window = BrowserWindow.getFocusedWindow();
	const picked = window
		? await dialog.showOpenDialog(window, options)
		: await dialog.showOpenDialog(options);
	const [file] = picked.filePaths;
	return picked.canceled || !file ? null : file;
}

export const nativeAvatarCodec: AvatarCodec = {
	squarePng: (bytes, side) => {
		const image = nativeImage.createFromBuffer(bytes);
		if (image.isEmpty()) throw new Error('The image could not be decoded');
		const {width, height} = image.getSize();
		const edge = Math.min(width, height);
		const square = image
			.crop({
				x: Math.floor((width - edge) / 2),
				y: Math.floor((height - edge) / 2),
				width: edge,
				height: edge,
			})
			.resize({width: side, height: side, quality: 'best'});
		return {width, height, png: square.toPNG()};
	},
};
