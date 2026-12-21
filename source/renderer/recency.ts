const DAY_MS = 86_400_000;

function localDayNumber(date: Date): number {
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

export function calendarDaysSince(iso: string, now: Date): number | null {
	const days = localDayNumber(now) - localDayNumber(new Date(iso));
	return Number.isNaN(days) ? null : days;
}

export function dayAge(iso: string, now: Date): string | null {
	const days = calendarDaysSince(iso, now);
	if (days === null) return null;
	if (days <= 0) return 'today';
	if (days === 1) return 'yesterday';
	return `${days} days ago`;
}

export function recencyLabel(iso: string, now: Date): string | null {
	const age = dayAge(iso, now);
	if (age === null) return null;
	const time = new Date(iso).toLocaleTimeString('en-GB', {
		hour: '2-digit',
		minute: '2-digit',
	});
	return `${age}, ${time}`;
}

export function shortRoot(root: string): string {
	const match =
		/^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\]|$)(.*)$/.exec(
			root,
		);
	if (!match) return root;
	const rest = match[1] ?? '';
	return `~${rest}`;
}
