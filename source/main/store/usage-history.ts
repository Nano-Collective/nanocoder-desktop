import {z} from 'zod';
import {redact} from '@/main/nanocoder/stderr-ring';
import type {SqlDatabase} from '@/main/store/contracts';
import {transaction} from '@/main/store/migrations';
import type {ProjectConfigSelect, StreamUsage} from '@/shared/ipc';
import {
	localDay,
	type UsageAction,
	type UsageHistory,
	type UsageSelection,
	usageAmounts,
} from '@/shared/usage';

const limit = 10_000;
const label = z
	.string()
	.max(128)
	.regex(/^[\p{L}\p{N}][\p{L}\p{N} ._+():/-]*$/u)
	.refine(
		value =>
			!value.includes('//') &&
			!value.includes('../') &&
			redact(value) === value,
	);
const rowSchema = z.object({
	at: z.number().int(),
	provider: label.nullable(),
	model: label.nullable(),
	tokens: z.number().int().positive().nullable(),
	estimate: z.number().positive().nullable(),
	threadId: z.uuid(),
	title: z.string().max(500),
});

export function usageSelection(
	options: ProjectConfigSelect[] | undefined,
): UsageSelection {
	const current = (id: 'provider' | 'model') => {
		const parsed = label.safeParse(
			options?.find(option => option.id === id)?.currentValue,
		);
		return parsed.success ? parsed.data : null;
	};
	return {provider: current('provider'), model: current('model')};
}

export function usageHistory(database: SqlDatabase, now = Date.now) {
	const prune = () =>
		database
			.prepare('DELETE FROM usage_turn WHERE ended_at < ?')
			.run(localDay(now(), -29));
	prune();
	const read = (): UsageHistory => {
		prune();
		const settings = database
			.prepare('SELECT enabled, since FROM usage_settings')
			.get();
		const rows = database
			.prepare(`
			SELECT u.ended_at AS at, u.provider, u.model, u.tokens, u.estimate, t.id AS threadId, t.title
			FROM usage_turn u JOIN turn_summary s ON u.turn_id = s.id JOIN thread t ON t.id = s.thread_id
			WHERE t.removal_expires_at IS NULL AND u.ended_at < ?
			ORDER BY u.ended_at DESC, u.turn_id LIMIT ?
		`)
			.all(localDay(now(), 1), limit + 1);
		return {
			enabled: settings?.enabled === 1,
			since: typeof settings?.since === 'number' ? settings.since : null,
			rows: rows.slice(0, limit).map(row => rowSchema.parse(row)),
			truncated: rows.length > limit,
		};
	};
	return {
		read,
		change(action: UsageAction) {
			transaction(database, () => {
				if (action === 'clear') {
					database.exec('DELETE FROM usage_turn');
					database
						.prepare(`UPDATE usage_settings SET generation = generation + 1,
						since = CASE WHEN enabled = 1 THEN ? END`)
						.run(now());
				} else {
					const enable = action === 'enable';
					database
						.prepare(
							'UPDATE usage_settings SET generation = generation + 1, enabled = ?, since = ?',
						)
						.run(Number(enable), enable ? now() : null);
				}
			});
			return read();
		},
		begin(): number | null {
			const generation = database
				.prepare('SELECT generation FROM usage_settings WHERE enabled = 1')
				.get()?.generation;
			return typeof generation === 'number' ? generation : null;
		},
		record(
			generation: number,
			turnId: string,
			endedAt: number,
			selection: UsageSelection,
			usage?: StreamUsage,
		) {
			const {tokens, estimate} = usageAmounts(usage);
			prune();
			database
				.prepare(`
				INSERT INTO usage_turn (turn_id, ended_at, provider, model, tokens, estimate)
				SELECT ?, ?, ?, ?, ?, ? FROM usage_settings WHERE enabled = 1 AND generation = ?
				ON CONFLICT(turn_id) DO NOTHING
			`)
				.run(
					turnId,
					endedAt,
					selection.provider,
					selection.model,
					tokens,
					estimate,
					generation,
				);
		},
	};
}
