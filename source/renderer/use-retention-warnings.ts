import * as React from 'react';
import type {RetentionWarnings} from '@/shared/retention';

// Threads whose saved session Nanocoder may delete soon, in every project (CHAT-23). Metadata only.
export function useRetentionWarnings(
	refreshKey: string,
): RetentionWarnings | null {
	const [warnings, setWarnings] = React.useState<RetentionWarnings | null>(
		null,
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey asks for another read.
	React.useEffect(() => {
		let current = true;
		let revision = 0;
		const reload = () => {
			const request = ++revision;
			void window.desktop
				.getRetentionWarnings({})
				.then(result => {
					if (current && request === revision && result.ok)
						setWarnings(result.value);
				})
				.catch(() => {});
		};
		reload();
		window.addEventListener('focus', reload);
		const timer = window.setInterval(reload, 3_600_000);
		return () => {
			current = false;
			window.removeEventListener('focus', reload);
			window.clearInterval(timer);
		};
	}, [refreshKey]);
	return warnings;
}
