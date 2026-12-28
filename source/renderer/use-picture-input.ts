import * as React from 'react';
import {type AttachmentChip, MAX_ATTACHMENTS} from '@/renderer/attachments';
import {pictureAttachment} from '@/renderer/image-canvas';
import {MAX_PROMPT_IMAGES, type PromptImage} from '@/shared/ipc';

export function usePictureInput(
	scope: string | undefined,
	attachments: readonly AttachmentChip[] | undefined,
	onPicture: ((image: PromptImage) => void) | undefined,
) {
	const [dragging, setDragging] = React.useState(false);
	const [error, setError] = React.useState('');
	const [pending, setPending] = React.useState<File[]>([]);
	const enabled = !!onPicture;
	const previous = React.useRef(scope);
	const capacity = Math.min(
		MAX_ATTACHMENTS - (attachments?.length ?? 0),
		MAX_PROMPT_IMAGES - (attachments?.filter(chip => chip.image).length ?? 0),
	);
	const receive = (files: FileList) => {
		if (!enabled || !files.length) return;
		const images = Array.from(files).filter(file =>
			file.type.startsWith('image/'),
		);
		if (!images.length) {
			setError('Choose a raster image up to 10 MiB.');
			return;
		}
		const room = Math.max(0, capacity - pending.length);
		setError(
			images.length > room
				? 'Attach up to four images and twenty items per message.'
				: '',
		);
		if (room) setPending(current => [...current, ...images.slice(0, room)]);
	};
	React.useLayoutEffect(() => {
		if (enabled && previous.current === scope) return;
		previous.current = scope;
		setDragging(false);
		setError('');
		setPending([]);
	}, [scope, enabled]);
	const attach = React.useEffectEvent((image: PromptImage) => {
		if (capacity > 0) onPicture?.(image);
		else setError('Attach up to four images and twenty items per message.');
	});
	const file = pending[0];
	React.useEffect(() => {
		if (!file) return;
		let active = true;
		void pictureAttachment(file)
			.then(image => {
				if (!active) return;
				if (image) attach(image);
				else setError('This image exceeds 3 MiB. Resize it and try again.');
			})
			.catch(() => {
				if (active)
					setError(
						'Cannot open this image. Choose a raster image up to 10 MiB.',
					);
			})
			.finally(() => {
				if (active) setPending(current => current.slice(1));
			});
		return () => {
			active = false;
		};
	}, [file]);
	return {
		receive,
		error,
		dragging,
		pending: !!file,
		events: {
			onDragOver(event: React.DragEvent<HTMLFormElement>) {
				if (!event.dataTransfer.types.includes('Files')) return;
				event.preventDefault();
				setDragging(enabled);
			},
			onDragLeave(event: React.DragEvent<HTMLFormElement>) {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null))
					setDragging(false);
			},
			onDrop(event: React.DragEvent<HTMLFormElement>) {
				setDragging(false);
				if (!event.dataTransfer.files.length) return;
				event.preventDefault();
				receive(event.dataTransfer.files);
			},
		},
	};
}
