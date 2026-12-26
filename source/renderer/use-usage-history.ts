import * as React from 'react';
import {localDay, type UsageAction, type UsageHistory} from '@/shared/usage';

export function useUsageHistory() {
	const [history, setHistory] = React.useState<UsageHistory>();
	const [error, setError] = React.useState(false);
	const [pending, setPending] = React.useState(false);
	const [today, setToday] = React.useState(() => localDay(Date.now()));
	const revision = React.useRef(0);
	const load = React.useCallback(async (action?: UsageAction) => {
		const request = ++revision.current;
		if (action) setPending(true);
		try {
			const result = await (action
				? window.desktop.changeUsageHistory({action})
				: window.desktop.getUsageHistory({}));
			if (request !== revision.current) return;
			if (result.ok) {
				setHistory(result.value);
				setToday(localDay(Date.now()));
			}
			setError(!result.ok);
		} catch {
			if (request === revision.current) setError(true);
		} finally {
			if (request === revision.current) setPending(false);
		}
	}, []);
	React.useEffect(() => {
		const refresh = () => void load();
		refresh();
		const unsubscribe = window.desktop.onProjectEvent(event => {
			if (event.type === 'turn' && event.result) refresh();
		});
		window.addEventListener('focus', refresh);
		const timer = window.setTimeout(
			refresh,
			Math.max(1, localDay(today, 1) - Date.now()),
		);
		return () => {
			revision.current++;
			window.clearTimeout(timer);
			window.removeEventListener('focus', refresh);
			unsubscribe();
		};
	}, [load, today]);
	return {history, error, pending, today, load};
}
