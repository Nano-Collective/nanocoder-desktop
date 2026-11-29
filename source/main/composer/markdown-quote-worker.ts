import {createMarkdownQuoteMatcher} from '@/main/composer/markdown-text';

interface MatchCommand {
	type: 'match';
	requestId: string;
	projectId: string;
	threadId: string;
	rowKey: string;
	markdown: string;
	quote: string;
}

type WorkerCommand =
	| MatchCommand
	| {type: 'clear-thread'; projectId: string; threadId: string}
	| {type: 'clear-project'; projectId: string};

const port = process.parentPort;
if (!port) throw new Error('Citation validation requires a utility process');

const MAX_CACHED_MATCHERS = 8;
const matchers = new Map<
	string,
	{
		projectId: string;
		threadId: string;
		matcher: ReturnType<typeof createMarkdownQuoteMatcher>;
	}
>();

function clearWhere(
	predicate: (entry: {projectId: string; threadId: string}) => boolean,
) {
	for (const [key, entry] of matchers) {
		if (predicate(entry)) matchers.delete(key);
	}
}

port.on('message', async ({data}: {data: WorkerCommand}) => {
	if (data.type === 'clear-thread') {
		clearWhere(
			entry =>
				entry.projectId === data.projectId && entry.threadId === data.threadId,
		);
		return;
	}
	if (data.type === 'clear-project') {
		clearWhere(entry => entry.projectId === data.projectId);
		return;
	}
	const {projectId, threadId, rowKey, markdown, quote, requestId} = data;
	const key = JSON.stringify([projectId, threadId, rowKey]);
	let cached = matchers.get(key);
	if (cached && cached.matcher.source !== markdown) {
		matchers.delete(key);
		cached = undefined;
	}
	if (!cached) {
		cached = {
			projectId,
			threadId,
			matcher: createMarkdownQuoteMatcher(markdown),
		};
	}
	matchers.delete(key);
	matchers.set(key, cached);
	while (matchers.size > MAX_CACHED_MATCHERS) {
		const oldest = matchers.keys().next().value;
		if (oldest === undefined) break;
		matchers.delete(oldest);
	}
	try {
		port.postMessage({
			requestId,
			matched: await cached.matcher.matchesAsync(quote),
		});
	} catch {
		port.postMessage({requestId, failed: true});
	}
});
