import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {localDay} from '@/shared/usage';

const providers = {
	a: ['Anthropic', 'claude-sonnet-5-5', 'claude-haiku-4-5'],
	l: ['Ollama', 'qwen3-coder:30b', 'gpt-oss:20b'],
	z: ['Z.ai Coding', 'glm-5.3', 'glm-5-flash'],
	r: ['OpenRouter', 'anthropic/claude-sonnet-5-5', 'openai/gpt-oss-120b'],
	c: ['ChatGPT', 'gpt-6.1-sol'],
};
const titles = [
	'Review cache invalidation',
	'Refine empty states',
	'Keyboard shortcuts',
	'Release checklist',
	'Fix reconnect logic',
	'Update the CLI guide',
	'Add regression tests for reconnecting',
	'Rework the command menu',
	'Reduce cold starts',
	'Trace flaky webhook tests',
];
const schedule = [
	4, 3, 8, 7, 4, 0, 5, 9, 13, 6, 5, 8, 11, 4, 3, 0, 7, 12, 8, 5, 9, 14, 5, 2, 5,
	9, 6, 12, 9,
];

export function seedUsageDesign(work: string) {
	const db = new DatabaseSync(path.join(work, 'profile', 'desktop.sqlite'));
	let seed = 5437;
	const random = (n: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return Math.floor((n * seed) / 4294967296);
	};
	try {
		db.exec('BEGIN IMMEDIATE');
		const threads = titles.map(title => {
			const id = randomUUID();
			db.prepare(`INSERT INTO thread (id,project_id,title,archive_state,run_state,last_activity_at,session_cwd,mode)
				SELECT ?,project_id,?,'active','ready',last_activity_at,session_cwd,'normal' FROM thread WHERE title='Export filtered rows as CSV'`).run(
				id,
				title,
			);
			return id;
		});
		const summary = db.prepare(
			`INSERT INTO turn_summary (id,thread_id,status,touched_files,started_at,ended_at) VALUES (?,?,'completed','[]',?,?)`,
		);
		const usage = db.prepare('INSERT INTO usage_turn VALUES (?,?,?,?,?,?)');
		const today = Date.now();
		for (const [d, n] of schedule.entries()) {
			const time = localDay(today, d - 29) + 12 * 3600000;
			const stamp = new Date(time).toISOString();
			for (let i = 0; i < n; i++) {
				const mix =
					d % 4 === 1
						? 'aaallzzzzr'
						: d % 6 === 0
							? 'aallllrzaz'
							: 'aaaazzallr';
				const key = (
					d < 15 && i === 0 && d % 3 === 0
						? 'c'
						: d === 23
							? 'r'
							: mix[random(10)]
				) as keyof typeof providers;
				const bucket = {
					a: [1, 2, 4, 5, 7],
					z: [2, 3, 5, 8, 9],
					l: [1, 4, 6, 8, 9],
					r: [3, 6, 7],
					c: [10],
				}[key];
				const thread = threads[bucket[random(bucket.length)] - 1];
				const missing =
					(key === 'r' && (d === 23 || random(4) === 0)) ||
					(key === 'l' && random(6) === 0);
				const secondary = key !== 'c' && random(5) === 0;
				const input = missing ? 0 : 1350 + random(key === 'a' ? 9000 : 6500);
				const output = missing ? 0 : 200 + random(1800);
				random(5);
				const rates =
					key === 'a'
						? secondary
							? [1, 5]
							: [3, 15]
						: key === 'z' && !secondary
							? [2, 6]
							: null;
				const estimate = rates
					? (input * rates[0] + output * rates[1]) / 1e6
					: null;
				const [provider, primary, other] = providers[key];
				const id = randomUUID();
				summary.run(id, thread, stamp, stamp);
				usage.run(
					id,
					time,
					provider,
					secondary ? other : primary,
					missing ? null : input + output,
					estimate,
				);
			}
		}
		db.exec('COMMIT');
	} finally {
		db.close();
	}
}
