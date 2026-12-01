import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {IpcFailure} from '@/main/ipc/handle-request';
import {
	authenticatedPromptFingerprint,
	promptFingerprint,
} from '@/main/store/prompt-authenticator';
import {
	THREAD_HISTORY_LIMIT,
	type ThreadHistory,
	type ThreadHistoryPatch,
	type ThreadHistoryScope,
	threadHistoryPatchSchema,
	threadHistoryScopeSchema,
} from '@/main/store/thread-execution-identities';
import {boundedIdentity, validate} from '@/main/store/validation';
import type {ReplayObservation} from '@/main/threads/thread-history-observer';
import {
	MAX_THREAD_BATCH_EVENTS,
	MAX_THREAD_REPLAY_EVENTS,
	THREAD_SEQUENCE_WIDTH,
} from '@/main/threads/thread-sequence';
import type {TurnEvent} from '@/shared/ipc';

interface ReplayShape {
	user: Extract<TurnEvent, {type: 'user'}>;
	tools: Array<{index: number; tool: Extract<TurnEvent, {type: 'tool'}>}>;
}

function exactTurnLayout(history: ThreadHistory, shapes: ReplayShape[]) {
	if (history.turns.length !== shapes.length) return false;
	const byTurn = new Map<string, ThreadHistory['executions']>();
	for (const execution of history.executions) {
		const rows = byTurn.get(execution.turnId) ?? [];
		rows.push(execution);
		byTurn.set(execution.turnId, rows);
	}
	if (
		history.executions.length !==
		shapes.reduce((total, shape) => total + shape.tools.length, 0)
	)
		return false;
	return history.turns.every((turn, index) => {
		const rows = byTurn.get(turn.id) ?? [];
		const tools = shapes[index].tools;
		return (
			turn.ordinal === index &&
			rows.length === tools.length &&
			rows.every(
				(row, ordinal) =>
					row.ordinal === ordinal && row.toolCallId === tools[ordinal].tool.id,
			)
		);
	});
}

function exactHistory(history: ThreadHistory, shapes: ReplayShape[]) {
	return history.complete && exactTurnLayout(history, shapes);
}

function markRecallablePrompts(
	key: Uint8Array,
	scope: ThreadHistoryScope,
	turns: ThreadHistory['turns'],
	shapes: ReplayShape[],
) {
	const remaining = new Map<string, number>();
	for (const turn of turns) {
		if (!turn.promptTag) continue;
		const fingerprint = authenticatedPromptFingerprint(
			key,
			{...scope, turnId: turn.id},
			turn.promptTag,
		);
		if (fingerprint)
			remaining.set(fingerprint, (remaining.get(fingerprint) ?? 0) + 1);
	}
	// When replay repeats text, prefer the newest occurrence of each verified prompt.
	for (let i = shapes.length - 1; i >= 0 && remaining.size; i--) {
		const user = shapes[i].user;
		const fingerprint = promptFingerprint(key, scope, user.text);
		if (!fingerprint) continue;
		const count = remaining.get(fingerprint);
		if (count === undefined) continue;
		delete user.excludeFromHistory;
		if (count === 1) remaining.delete(fingerprint);
		else remaining.set(fingerprint, count - 1);
	}
}

export function mapThreadReplay(input: {
	scope: ThreadHistoryScope;
	history?: ThreadHistory;
	generation: number;
	firstSequence: number;
	epoch: string;
	events: TurnEvent[];
	promptKey?: Uint8Array;
}) {
	const scope = validate(threadHistoryScopeSchema, input.scope);
	const epoch = validate(z.uuid(), input.epoch);
	validate(
		z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
		input.firstSequence,
	);
	if (
		!Array.isArray(input.events) ||
		input.events.length > MAX_THREAD_REPLAY_EVENTS ||
		Buffer.byteLength(JSON.stringify(input.events), 'utf8') > 16 * 1024 * 1024
	)
		throw new IpcFailure('VALIDATION', 'The replay history is too large');
	const slot = (index: number) =>
		input.firstSequence +
		Math.floor(index / MAX_THREAD_BATCH_EVENTS) * THREAD_SEQUENCE_WIDTH +
		(index % MAX_THREAD_BATCH_EVENTS);
	const highWaterMark = input.events.length
		? slot(input.events.length - 1) + 1
		: input.firstSequence;
	validate(
		z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
		highWaterMark,
	);
	const events = structuredClone(input.events);
	const turns: ThreadHistoryPatch['turns'] = [];
	const executions: ThreadHistoryPatch['executions'] = [];
	const observations: ReplayObservation[] = [];
	const shapes: ReplayShape[] = [];
	const toolIds = new Set<string>();
	let complete = true;
	for (const [index, event] of events.entries()) {
		if (event.type === 'user') {
			// Fail closed: replayed prompts are excluded until proven typed-only.
			event.excludeFromHistory = true;
			if (!event.text.trim()) complete = false;
			shapes.push({user: event, tools: []});
		} else if (event.type === 'tool') {
			validate(boundedIdentity(512), event.id);
			delete event.approvalOnly;
			event.history = {outcome: 'unknown'};
			event.status = 'unknown';
			if (event.delegation) event.delegation.history = true;
			const shape = shapes.at(-1);
			if (!shape || toolIds.has(event.id)) complete = false;
			toolIds.add(event.id);
			shape?.tools.push({index, tool: event});
		} else if (
			event.type === 'permission' ||
			event.type === 'permission-closed'
		) {
			throw new IpcFailure('DENIED', 'The replay contains live-only updates');
		} else if (
			((event.type === 'text' || event.type === 'thought') &&
				event.text.length > 0 &&
				!shapes.length) ||
			[
				'subagent',
				'session-message',
				'compaction',
				'compaction-chunk',
			].includes(event.type)
		) {
			complete = false;
		}
	}
	if (input.promptKey && input.history)
		markRecallablePrompts(input.promptKey, scope, input.history.turns, shapes);
	const keys = shapes.map(shape =>
		JSON.stringify(shape.tools.map(({tool}) => tool.id)),
	);
	if (new Set(keys).size !== keys.length) complete = false;
	if (input.history && !exactHistory(input.history, shapes)) complete = false;
	if (
		shapes.length > THREAD_HISTORY_LIMIT ||
		toolIds.size > THREAD_HISTORY_LIMIT
	)
		complete = false;
	if (complete) {
		const previousExecutions = new Map(
			input.history?.executions.map(execution => [
				JSON.stringify([execution.turnId, execution.ordinal]),
				execution,
			]),
		);
		for (const [ordinal, shape] of shapes.entries()) {
			const turn = input.history?.turns[ordinal] ?? {
				id: randomUUID(),
				ordinal,
				outcome: 'unknown' as const,
			};
			turns.push({...turn});
			for (const [toolOrdinal, {index, tool}] of shape.tools.entries()) {
				const execution = previousExecutions.get(
					JSON.stringify([turn.id, toolOrdinal]),
				) ?? {
					id: randomUUID(),
					turnId: turn.id,
					toolCallId: tool.id,
					ordinal: toolOrdinal,
					outcome: 'unknown' as const,
				};
				executions.push({...execution});
				tool.history = {outcome: execution.outcome};
				tool.status =
					execution.outcome === 'interrupted' ? 'cancelled' : execution.outcome;
				observations.push({
					context: {
						...scope,
						turnId: turn.id,
						executionId: execution.id,
						toolCallId: tool.id,
						generation: input.generation,
						sequence: slot(index),
						source: 'replay',
						terminalEvidence:
							execution.outcome === 'unknown'
								? 'replay-synthetic'
								: 'previously-known',
						replayEpoch: epoch,
						replayCommitted: true,
					},
					tool,
				});
			}
		}
	}
	const patch = {
		expectedRevision: input.history?.revision ?? null,
		generation: input.generation,
		sequence: highWaterMark,
		complete,
		turns,
		executions,
	};
	validate(threadHistoryPatchSchema, {
		...patch,
		source: 'replay',
		agentRuns: [],
	});
	return {patch, observations, events};
}
