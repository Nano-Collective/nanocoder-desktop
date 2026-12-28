import test from 'ava';
import {type TranscriptItem} from '@/renderer/transcript';
import {findTranscriptMatches} from '@/renderer/transcript-find';

const items: TranscriptItem[] = [
	{kind: 'user', text: 'Find the API client', messageId: 'u1'},
	{kind: 'agent', text: 'The api is in src/api.ts', messageId: 'a1'},
	{kind: 'thought', text: 'api thought, not searched', messageId: 't1'},
	{
		kind: 'tool',
		id: 'call-1',
		title: 'read src/api.ts',
		status: 'completed',
		details: {
			locations: [{path: 'src/api.ts', line: 12}, {path: 'api/index.ts'}],
			input: '{"path": "src/api.ts"}',
			output: 'api ok',
			content: ['first api line', 'second line'],
		},
	},
	{
		kind: 'tool',
		id: 'call-2',
		title: 'delegate api work',
		status: 'in_progress',
		delegation: {history: false, task: 'api task'},
		details: {output: 'api hidden under the card'},
	},
	{kind: 'failure', text: 'api failure text'},
];

test('a query finds user, agent, tool title and tool details, in row order', t => {
	const matches = findTranscriptMatches(items, 'api');
	t.deepEqual(
		matches.map(match => match.id),
		[
			'user:u1:0:user:0:0',
			'agent:a1:0:agent:0:0',
			'agent:a1:0:agent:0:1',
			'tool:call-1:0:tool-title:0:0',
			'tool:call-1:0:tool-location:0:0',
			'tool:call-1:0:tool-location:1:0',
			'tool:call-1:0:tool-input:0:0',
			'tool:call-1:0:tool-output:0:0',
			'tool:call-1:0:tool-content:0:0',
			'tool:call-2:0:tool-title:0:0',
		],
	);
});

test('many bracket-prefixed lines without closing brackets stay fast to search', t => {
	const lines = Array.from({length: 2000}, (_, index) => `[line ${index}`);
	const items: TranscriptItem[] = [{kind: 'agent', text: lines.join('\n')}];
	t.is(findTranscriptMatches(items, 'line 1999').length, 1);
});

test('CHAT-05 Find uses the displayed HTML view, not a cached source match', t => {
	const text = '<p class="marker">North <b>pier</b></p>';
	const agent: TranscriptItem = {kind: 'agent', text};
	const rows: TranscriptItem[] = [{kind: 'user', text}, agent];
	const find = (query: string, displayed: string) =>
		findTranscriptMatches(rows, query, new Map([[agent, displayed]])).map(
			match => match.target.field,
		);
	t.deepEqual(find('marker', text), ['user', 'agent']);
	t.deepEqual(find('marker', 'North pier'), ['user']);
	t.deepEqual(find('North pier', 'North pier'), ['agent']);
	t.deepEqual(find('North pier', text), []);
	t.deepEqual(find('North', ''), ['user']);
});
