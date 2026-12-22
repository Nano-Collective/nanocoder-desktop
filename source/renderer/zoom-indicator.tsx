import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {Button} from '@/renderer/ui';

const HIDE_AFTER_MS = 2500;

export function ZoomIndicator({
	percent,
	onReset,
}: {
	percent: number | null;
	onReset: () => void;
}): React.ReactElement | null {
	if (percent === null) return null;
	return (
		<div className="zoom-indicator" role="status" aria-label="zoom level">
			<Icon name="search" />
			<span className="zoom-indicator-value">{percent}%</span>
			<Button onClick={onReset} disabled={percent === 100}>
				Reset
			</Button>
		</div>
	);
}

// Zoom changes the device pixel ratio, which a plain window resize does not.
function watchPixelRatio(onChange: () => void): () => void {
	let query: MediaQueryList | undefined;
	const listen = () => {
		query?.removeEventListener('change', handle);
		query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
		query.addEventListener('change', handle);
	};
	const handle = () => {
		listen();
		onChange();
	};
	listen();
	return () => query?.removeEventListener('change', handle);
}

export function ZoomWatcher(): React.ReactElement | null {
	const [percent, setPercent] = React.useState<number | null>(null);
	const [hovered, setHovered] = React.useState(false);
	const [focused, setFocused] = React.useState(false);
	const held = hovered || focused;

	React.useEffect(
		() =>
			watchPixelRatio(() => {
				void window.desktop.getZoom().then(result => {
					if (!result.ok) return;
					setPercent(result.value);
				});
			}),
		[],
	);

	React.useEffect(() => {
		if (percent === null || held) return;
		const timer = setTimeout(() => setPercent(null), HIDE_AFTER_MS);
		return () => clearTimeout(timer);
	}, [percent, held]);

	const reset = React.useCallback(() => {
		void window.desktop.resetZoom().then(result => {
			if (result.ok) setPercent(result.value);
		});
	}, []);

	if (percent === null) return null;
	return (
		<div
			className="zoom-indicator-layer"
			onPointerEnter={() => setHovered(true)}
			onPointerLeave={() => setHovered(false)}
			onFocus={() => setFocused(true)}
			onBlur={() => setFocused(false)}
		>
			<ZoomIndicator percent={percent} onReset={reset} />
		</div>
	);
}
