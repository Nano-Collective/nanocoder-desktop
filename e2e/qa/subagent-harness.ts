import {createElement} from 'react';
import {flushSync} from 'react-dom';
import {createRoot, type Root} from 'react-dom/client';
import {ConversationStream} from '@/renderer/conversation-stream';
import type {TranscriptItem} from '@/renderer/transcript';

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let settle: (() => void) | undefined;
const calls: string[] = [];
const items: Extract<TranscriptItem, {kind: 'tool'}>[] = [
	'first',
	'second',
].map(id => ({
	kind: 'tool',
	id,
	title: `${id} • 1k tokens`,
	status: id === 'first' ? 'pending' : 'in_progress',
	delegation: {role: 'explore', task: `fixture ${id}`, history: false},
}));

export const subagentHarness = {
	render(
		owner: string,
		reject = false,
		stage: 'running' | 'append' | 'admitting' | 'next-turn' = 'running',
		lookups?: number,
	) {
		if (!root) {
			container = document.createElement('div');
			container.id = 'subagent-stop-fixture';
			container.style.position = 'fixed';
			container.style.inset = '0';
			container.style.zIndex = '30';
			document.body.append(container);
			root = createRoot(container);
		}
		const settled = items.map(item => ({
			...item,
			turnOutcome: 'completed' as const,
		}));
		const next = {...items[1]};
		const transcript =
			stage === 'append'
				? [...items, {...next, id: 'third'}]
				: stage === 'admitting'
					? settled
					: stage === 'next-turn'
						? [
								...settled,
								{kind: 'user' as const, text: 'next fixture turn'},
								next,
							]
						: items;
		flushSync(() =>
			root?.render(
				createElement(ConversationStream, {
					transcript: {
						items: lookups
							? Array.from(
									{length: lookups},
									(_, i): TranscriptItem => ({
										kind: 'tool',
										id: String(i),
										title:
											i === 2
												? 'read_file: main.ts (explore)'
												: `search_file_contents: source/${i} (explore)`,
										status: i === 2 ? 'failed' : 'completed',
										approvalOnly: true,
										details: {output: i === 2 ? 'read failed' : `result ${i}`},
									}),
								)
							: transcript,
						permissions: [],
					},
					running: true,
					onStopTurn: () => {
						calls.push(owner);
						return reject
							? Promise.reject(new Error('fixture failure'))
							: new Promise<void>(resolve => {
									settle = resolve;
								});
					},
				}),
			),
		);
	},
	showAnswer(text: string) {
		flushSync(() =>
			root?.render(
				createElement(ConversationStream, {
					transcript: {
						items: [...items, {kind: 'agent', text, rowId: 'answer'}],
						permissions: [],
					},
					running: true,
				}),
			),
		);
		return container?.querySelector('.stream-cursor .stream-markdown')
			?.textContent;
	},
	calls: () => [...calls],
	release() {
		settle?.();
		settle = undefined;
	},
	dispose() {
		settle?.();
		settle = undefined;
		root?.unmount();
		container?.remove();
		root = undefined;
		container = undefined;
		calls.length = 0;
	},
};
