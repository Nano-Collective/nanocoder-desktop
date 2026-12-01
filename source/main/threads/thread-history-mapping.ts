import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {IpcFailure} from '@/main/ipc/handle-request';
import {promptTagMatches} from '@/main/store/prompt-authenticator';
import {
	THREAD_HISTORY_LIMIT,
	type ThreadHistory,
	type ThreadHistoryPatch,
	type ThreadHistoryScope,
	type TurnIdentity,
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

function replayToolOffsets(history: ThreadHistory, shapes: ReplayShape[]) {
	const ordinals = new Map(history.turns.map(turn => [turn.id, turn.ordinal]));
	const byTool = new Map<string, number | undefined>();
	for (const execution of history.executions) {
		byTool.set(
			execution.toolCallId,
			byTool.has(execution.toolCallId)
				? undefined
				: ordinals.get(execution.turnId),
		);
	}
	const offsets = new Set<number>();
	for (const [index, shape] of shapes.entries()) {
		for (const {tool} of shape.tools) {
			const ordinal = byTool.get(tool.id);
			if (ordinal !== undefined) offsets.add(ordinal - index);
		}
	}
	return offsets;
}

function markRecallablePrompts(
	key: Uint8Array,
	scope: ThreadHistoryScope,
	history: ThreadHistory,
	shapes: ReplayShape[],
	sameLayout: boolean,
) {
	const {turns} = history;
	const offset = turns.length - shapes.length;
	if (
		!shapes.length ||
		offset < 0 ||
		(!history.complete && turns.length >= THREAD_HISTORY_LIMIT) ||
		(offset === 0 && !sameLayout) ||
		turns.some((turn, index) => turn.ordinal !== index)
	)
		return;
	const authenticates = (turn: TurnIdentity, text: string) =>
		turn.promptTag !== undefined &&
		promptTagMatches(key, {...scope, turnId: turn.id}, text, turn.promptTag);
	const verified = [...shapes.keys()].filter(index =>
		authenticates(turns[offset + index], shapes[index].user.text),
	);
	if (offset > 0 && verified.length) {
		// A clear removes a prefix. A surviving tool ID can establish the shift.
		const toolOffsets = replayToolOffsets(history, shapes);
		if (
			toolOffsets.size > 0 &&
			(toolOffsets.size !== 1 || !toolOffsets.has(offset))
		)
			return;
		if (!toolOffsets.size) {
			// Bound alternate alignments by comparison and JSON encoding cost.
			let budget = 64 * 1024 * 1024;
			for (let start = 0; start < offset; start++) {
				const possible = verified.every(index => {
					const turn = turns[start + index];
					const text = shapes[index].user.text;
					budget -= 1024 + 6 * text.length;
					return budget >= 0 && (!turn.promptTag || authenticates(turn, text));
				});
				if (possible || budget < 0) return;
			}
		}
	}
	for (const index of verified) delete shapes[index].user.excludeFromHistory;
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
	const sameLayout =
		input.history !== undefined && exactTurnLayout(input.history, shapes);
	if (complete && input.promptKey && input.history)
		markRecallablePrompts(
			input.promptKey,
			scope,
			input.history,
			shapes,
			sameLayout,
		);
	const keys = shapes.map(shape =>
		JSON.stringify(shape.tools.map(({tool}) => tool.id)),
	);
	if (new Set(keys).size !== keys.length) complete = false;
	if (input.history && (!input.history.complete || !sameLayout))
		complete = false;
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
