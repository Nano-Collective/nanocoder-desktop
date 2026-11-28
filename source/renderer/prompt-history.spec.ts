import test from 'ava';
import {
	extractPromptHistory,
	idlePromptHistoryWalk,
	type PromptHistoryKeyEvent,
	type PromptHistoryStep,
	type PromptHistoryWalk,
	stepPromptHistory,
	syncPromptHistoryOnDraft,
} from '@/renderer/prompt-history';
import type {TranscriptItem} from '@/renderer/transcript';

const prompts = ['one', 'two', 'three'];

const key = (
	value: string,
	patch: Partial<PromptHistoryKeyEvent> = {},
): PromptHistoryKeyEvent => ({
	key: value,
	shiftKey: false,
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	isComposing: false,
	...patch,
});

const up = key('ArrowUp');
const down = key('ArrowDown');

function press(
	walk: PromptHistoryWalk,
	event: PromptHistoryKeyEvent,
	options: {
		draft?: string;
		hasAttachments?: boolean;
		history?: readonly string[];
	} = {},
): PromptHistoryStep {
	return stepPromptHistory(walk, {
		event,
		draft: options.draft ?? '',
		hasAttachments: options.hasAttachments ?? false,
		history: options.history ?? prompts,
	});
}

function recalled(
	step: PromptHistoryStep,
): Extract<PromptHistoryStep, {handled: true}> {
	if (!step.handled) throw new Error('the key was not handled');
	return step;
}

test('an empty transcript has no prompt history', t => {
	t.deepEqual(extractPromptHistory([]), []);
});

test('history keeps only user prompts, in transcript order', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: 'first'},
		{kind: 'agent', text: 'reply'},
		{kind: 'thought', text: 'thinking'},
		{kind: 'failure', text: 'boom'},
		{kind: 'notice', severity: 'info', title: 'note'},
		{kind: 'turn-metadata'},
		{kind: 'user', text: 'second'},
	];
	t.deepEqual(extractPromptHistory(items), ['first', 'second']);
});

test('history skips empty, whitespace-only and replay placeholder prompts', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: ''},
		{kind: 'user', text: '   \n'},
		{kind: 'user', text: '[image not displayed]'},
		{kind: 'user', text: '[audio not played]'},
		{kind: 'user', text: '[embedded resource not displayed]'},
		{kind: 'user', text: '[resource: notes.md (not opened)]'},
		{kind: 'user', text: 'kept'},
	];
	t.deepEqual(extractPromptHistory(items), ['kept']);
});

test('history keeps opened resources and prompts that only mention a placeholder', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: '[resource: notes.md]'},
		{kind: 'user', text: 'compare with [image not displayed] please'},
		{kind: 'user', text: '[resource: notes.md (not opened)] and more'},
	];
	t.deepEqual(extractPromptHistory(items), [
		'[resource: notes.md]',
		'compare with [image not displayed] please',
		'[resource: notes.md (not opened)] and more',
	]);
});

test('history skips replayed user messages marked excludeFromHistory', t => {
	const items: TranscriptItem[] = [
		{kind: 'user', text: 'typed only prompt'},
		{
			kind: 'user',
			text: 'prompt plus embedded file text from replay',
			excludeFromHistory: true,
		},
		{kind: 'user', text: 'later typed prompt'},
	];
	t.deepEqual(extractPromptHistory(items), [
		'typed only prompt',
		'later typed prompt',
	]);
});

test('history never reads attachmentSummary and never recalls it as text', t => {
	const withFiles: TranscriptItem = {kind: 'user', text: 'read these'};
	Object.defineProperty(withFiles, 'attachmentSummary', {
		enumerable: true,
		get() {
			throw new Error('attachmentSummary must not be read');
		},
	});
	const filesOnly: TranscriptItem = {
		kind: 'user',
		text: '',
		attachmentSummary: ['notes.md'],
	};
	t.deepEqual(extractPromptHistory([withFiles, filesOnly]), ['read these']);
});

test('ignored keys leave the walk exactly as it was', t => {
	const walking = {index: 1, recalledText: 'two'};
	for (const event of [
		key('a'),
		key('Enter'),
		key('ArrowLeft'),
		key('Escape'),
	]) {
		t.deepEqual(press(walking, event, {draft: 'two'}), {
			handled: false,
			walk: walking,
		});
	}
});

test('arrows with a modifier or during IME composition are not handled', t => {
	const events = [
		key('ArrowUp', {shiftKey: true}),
		key('ArrowUp', {altKey: true}),
		key('ArrowUp', {ctrlKey: true}),
		key('ArrowUp', {metaKey: true}),
		key('ArrowUp', {isComposing: true}),
		{...up, keyCode: 229},
	];
	for (const event of events) {
		t.deepEqual(press(idlePromptHistoryWalk, event), {
			handled: false,
			walk: idlePromptHistoryWalk,
		});
	}
	const walking = {index: 1, recalledText: 'two'};
	t.deepEqual(
		press(walking, key('ArrowUp', {shiftKey: true}), {draft: 'two'}),
		{
			handled: false,
			walk: walking,
		},
	);
});

test('an empty history recalls nothing', t => {
	t.deepEqual(press(idlePromptHistoryWalk, up, {history: []}), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
});

test('the first ArrowUp recalls the newest prompt into an empty draft', t => {
	t.deepEqual(press(idlePromptHistoryWalk, up), {
		handled: true,
		draft: 'three',
		walk: {index: 2, recalledText: 'three'},
	});
});

test('a single prompt is recalled, stays put when pressed again, then clears', t => {
	const single = ['only'];
	let step = recalled(press(idlePromptHistoryWalk, up, {history: single}));
	t.is(step.draft, 'only');
	step = recalled(press(step.walk, up, {draft: step.draft, history: single}));
	t.is(step.draft, 'only');
	t.deepEqual(step.walk, {index: 0, recalledText: 'only'});
	t.deepEqual(press(step.walk, down, {draft: step.draft, history: single}), {
		handled: true,
		draft: '',
		walk: idlePromptHistoryWalk,
	});
});

test('ArrowUp walks back through prompts and stops at the oldest', t => {
	let step = recalled(press(idlePromptHistoryWalk, up));
	t.is(step.draft, 'three');
	step = recalled(press(step.walk, up, {draft: step.draft}));
	t.is(step.draft, 'two');
	step = recalled(press(step.walk, up, {draft: step.draft}));
	t.is(step.draft, 'one');
	step = recalled(press(step.walk, up, {draft: step.draft}));
	t.is(step.draft, 'one');
	t.deepEqual(step.walk, {index: 0, recalledText: 'one'});
});

test('ArrowDown walks forward and clears the draft after the newest prompt', t => {
	let step = recalled(
		press({index: 0, recalledText: 'one'}, down, {draft: 'one'}),
	);
	t.is(step.draft, 'two');
	t.deepEqual(step.walk, {index: 1, recalledText: 'two'});
	step = recalled(press(step.walk, down, {draft: step.draft}));
	t.is(step.draft, 'three');
	t.deepEqual(step.walk, {index: 2, recalledText: 'three'});
	step = recalled(press(step.walk, down, {draft: step.draft}));
	t.deepEqual(step, {handled: true, draft: '', walk: idlePromptHistoryWalk});
});

test('ArrowDown without a recall in progress is not handled', t => {
	t.deepEqual(press(idlePromptHistoryWalk, down), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
	t.deepEqual(press(idlePromptHistoryWalk, down, {draft: 'typed'}), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
});

test('a non-empty draft keeps the caret for ArrowUp', t => {
	t.deepEqual(press(idlePromptHistoryWalk, up, {draft: 'half a thought'}), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
});

test('editing a recalled prompt ends the walk and keeps the caret', t => {
	const walking = {index: 1, recalledText: 'two'};
	const edited = {draft: 'two, changed'};
	t.deepEqual(press(walking, up, edited), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
	t.deepEqual(press(walking, down, edited), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
});

test('attachments keep the caret and end any walk', t => {
	t.deepEqual(press(idlePromptHistoryWalk, up, {hasAttachments: true}), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
	t.deepEqual(
		press({index: 1, recalledText: 'two'}, up, {
			draft: 'two',
			hasAttachments: true,
		}),
		{handled: false, walk: idlePromptHistoryWalk},
	);
});

test('a thread switch to an empty history ends a walk', t => {
	const walking = {index: 1, recalledText: 'two'};
	t.deepEqual(press(walking, up, {draft: 'two', history: []}), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
	t.deepEqual(press(walking, down, {draft: 'two', history: []}), {
		handled: false,
		walk: idlePromptHistoryWalk,
	});
});

test('a thread switch resets a walk when the other draft differs', t => {
	const walking = {index: 1, recalledText: 'two'};
	t.deepEqual(syncPromptHistoryOnDraft(walking, ''), idlePromptHistoryWalk);
	t.deepEqual(syncPromptHistoryOnDraft(walking, 'two'), walking);
	t.deepEqual(
		syncPromptHistoryOnDraft(idlePromptHistoryWalk, 'anything'),
		idlePromptHistoryWalk,
	);
});

test('a walk index beyond a shorter history stops at its last prompt', t => {
	const step = recalled(
		press({index: 5, recalledText: 'x'}, up, {
			draft: 'x',
			history: ['a', 'x'],
		}),
	);
	t.deepEqual(step, {
		handled: true,
		draft: 'x',
		walk: {index: 1, recalledText: 'x'},
	});
});
