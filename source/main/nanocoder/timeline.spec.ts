import test from 'ava';
import {
	baselineFor,
	parseTimelineEntries,
	type TimelineEntry,
} from '@/main/nanocoder/timeline';

const entry = (over: Partial<TimelineEntry>): TimelineEntry => ({
	id: 'a',
	seq: 1,
	truncateToMessageIndex: 0,
	filesChanged: [],
	createdFiles: [],
	...over,
});

test('GIT-09 timeline entries keep only bounded fields and drop malformed rows', t => {
	t.deepEqual(
		parseTimelineEntries({
			entries: [
				{
					id: 'c1',
					seq: 1,
					truncateToMessageIndex: 2,
					filesChanged: ['a.txt'],
					createdFiles: ['b.txt'],
					turnId: 't1',
					title: 'ignored',
					toolName: 'write_file',
				},
				{id: 7, seq: 2, truncateToMessageIndex: 2, filesChanged: []},
				{id: 'c3', seq: 'x', truncateToMessageIndex: 2, filesChanged: []},
				{
					id: 'c4',
					seq: 4,
					truncateToMessageIndex: 2,
					filesChanged: [1],
					createdFiles: [],
				},
			],
		}),
		[
			{
				id: 'c1',
				seq: 1,
				truncateToMessageIndex: 2,
				filesChanged: ['a.txt'],
				createdFiles: ['b.txt'],
				turnId: 't1',
			},
		],
	);
	for (const value of [null, [], 'x', {}, {entries: 'x'}])
		t.is(parseTimelineEntries(value), undefined);
});

test('GIT-09 the baseline is the earliest checkpoint of the latest turn that touched the path', t => {
	const entries = [
		entry({id: 'old', seq: 1, truncateToMessageIndex: 1, filesChanged: ['a']}),
		entry({
			id: 'first',
			seq: 2,
			truncateToMessageIndex: 4,
			filesChanged: ['a'],
		}),
		entry({
			id: 'second',
			seq: 3,
			truncateToMessageIndex: 4,
			filesChanged: ['a', 'b'],
		}),
		entry({
			id: 'other',
			seq: 4,
			truncateToMessageIndex: 6,
			filesChanged: ['c'],
		}),
	];
	t.is(baselineFor(entries, 'a')?.entry.id, 'first');
	t.is(baselineFor(entries, 'b')?.entry.id, 'second');
	t.is(baselineFor(entries, 'c')?.entry.id, 'other');
	t.is(baselineFor(entries, 'missing'), undefined);
});
