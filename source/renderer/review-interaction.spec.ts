import test from 'ava';
import {
	emptyInteraction,
	interactionFor,
	storeInteraction,
} from '@/renderer/review-interaction';

test('GIT-07 replacing one file interaction leaves every other file untouched', t => {
	const first = {projectId: 'p', path: 'a.ts', staged: false, agent: false};
	const second = {projectId: 'p', path: 'b.ts', staged: false, agent: false};
	const original = storeInteraction({}, second, {
		...emptyInteraction,
		comment: 'keep me',
	});
	const next = storeInteraction(original, first, {
		...emptyInteraction,
		comment: 'new draft',
	});
	t.is(interactionFor(next, second).comment, 'keep me');
	t.deepEqual(interactionFor(original, first), emptyInteraction);
});
