import type {StreamUsage} from '@/shared/ipc';

export interface UsageSelection {
	provider: string | null;
	model: string | null;
}

export interface UsageRow extends UsageSelection {
	threadId: string;
	title: string;
	at: number;
	tokens: number | null;
	estimate: number | null;
}

export interface UsageHistory {
	enabled: boolean;
	since: number | null;
	rows: UsageRow[];
	truncated: boolean;
}

export type UsageAction = 'enable' | 'pause' | 'clear';

export function localDay(at: number, offset = 0): number {
	const date = new Date(at);
	return new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate() + offset,
	).getTime();
}

export function usageAmounts(usage?: StreamUsage) {
	const tokens = usage?.totalTokens;
	const estimate = usage?.cost;
	return {
		tokens: tokens && tokens > 0 ? tokens : null,
		estimate: estimate && estimate > 0 ? estimate : null,
	};
}
