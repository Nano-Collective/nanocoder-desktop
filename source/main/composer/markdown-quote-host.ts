import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {type UtilityProcess, utilityProcess} from 'electron';
import {IpcFailure} from '@/main/ipc/handle-request';

export interface MarkdownQuoteRequest {
	projectId: string;
	threadId: string;
	rowKey: string;
	markdown: string;
	quote: string;
}

interface MatchCommand extends MarkdownQuoteRequest {
	type: 'match';
	requestId: string;
}

type WorkerCommand =
	| MatchCommand
	| {type: 'clear-thread'; projectId: string; threadId: string}
	| {type: 'clear-project'; projectId: string};

type WorkerResponse =
	| {requestId: string; matched: boolean}
	| {requestId: string; failed: true};

interface PendingMatch {
	resolve(matched: boolean): void;
	reject(error: IpcFailure): void;
}

export interface MarkdownQuoteHost {
	matches(request: MarkdownQuoteRequest): Promise<boolean>;
	clearThread(projectId: string, threadId: string): void;
	clearProject(projectId: string): void;
	dispose(): void;
}

const MAX_PENDING_MATCHES = 8;
const unavailable = () =>
	new IpcFailure('UNAVAILABLE', 'Citation validation could not finish');

export function createUtilityMarkdownQuoteHost(): MarkdownQuoteHost {
	let utility: UtilityProcess | undefined;
	let spawned = false;
	let disposed = false;
	const pending = new Map<string, PendingMatch>();
	const queued: WorkerCommand[] = [];

	const flush = () => {
		if (!utility || !spawned || disposed) return;
		while (queued.length > 0) {
			const command = queued.shift();
			if (!command) continue;
			try {
				utility.postMessage(command);
			} catch {
				if (command.type === 'match') {
					const request = pending.get(command.requestId);
					pending.delete(command.requestId);
					request?.reject(unavailable());
				}
			}
		}
	};
	const failPending = () => {
		for (const request of pending.values()) request.reject(unavailable());
		pending.clear();
		queued.length = 0;
	};
	const ensureUtility = () => {
		if (utility || disposed) return;
		utility = utilityProcess.fork(
			path.join(import.meta.dirname, 'markdown-quote-worker.js'),
			[],
			{
				env: {NODE_ENV: process.env.NODE_ENV ?? 'production'},
				execArgv: [],
				stdio: 'ignore',
				serviceName: 'Nanocoder citation Markdown validator',
			},
		);
		utility.on('message', (response: WorkerResponse) => {
			const request = pending.get(response.requestId);
			if (!request) return;
			pending.delete(response.requestId);
			if ('failed' in response) request.reject(unavailable());
			else request.resolve(response.matched);
		});
		utility.once('spawn', () => {
			spawned = true;
			flush();
		});
		utility.once('exit', () => {
			utility = undefined;
			spawned = false;
			failPending();
		});
	};
	const send = (command: WorkerCommand) => {
		if (disposed || (!utility && command.type !== 'match')) return;
		queued.push(command);
		flush();
	};

	return {
		matches(request) {
			if (disposed) return Promise.reject(unavailable());
			if (pending.size >= MAX_PENDING_MATCHES)
				return Promise.reject(
					new IpcFailure('LIMIT', 'Too many citations are being validated'),
				);
			const requestId = randomUUID();
			return new Promise<boolean>((resolve, reject) => {
				pending.set(requestId, {resolve, reject});
				queued.push({type: 'match', requestId, ...request});
				try {
					ensureUtility();
					flush();
				} catch {
					pending.delete(requestId);
					const queuedIndex = queued.findIndex(
						command =>
							command.type === 'match' && command.requestId === requestId,
					);
					if (queuedIndex >= 0) queued.splice(queuedIndex, 1);
					reject(unavailable());
				}
			});
		},
		clearThread(projectId, threadId) {
			send({type: 'clear-thread', projectId, threadId});
		},
		clearProject(projectId) {
			send({type: 'clear-project', projectId});
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			failPending();
			utility?.kill();
			utility = undefined;
			spawned = false;
		},
	};
}
