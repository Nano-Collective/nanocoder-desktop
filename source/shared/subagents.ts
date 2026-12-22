export interface SubagentDisplay {
	role?: string;
	task?: string;
	history: boolean;
}

export function mergeDelegation(
	previous?: SubagentDisplay,
	next?: SubagentDisplay,
): SubagentDisplay | undefined {
	if (!previous || !next) return previous ?? next;
	if (previous.history !== next.history) return previous;
	const role = previous.role ?? next.role;
	const task = previous.task ?? next.task;
	return {history: previous.history, ...(role && {role}), ...(task && {task})};
}

export interface SubagentPermissionSource {
	kind: 'subagent';
	toolCallId: string;
	label?: string;
}

export function subagentLabel(
	value: unknown,
	maxBytes = 2048,
): string | undefined {
	return typeof value === 'string' &&
		value.trim().length > 0 &&
		new TextEncoder().encode(value).length <= maxBytes &&
		!/\p{Cc}|\p{Cf}/u.test(value)
		? value
		: undefined;
}
