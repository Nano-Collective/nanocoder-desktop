import test from 'ava';
import {
	claimDue,
	type LocalTask,
	projectTasks,
	reviseTask,
	settleTask,
} from '@/renderer/local-tasks';

const project = {
	id: 'project',
	canonicalRoot: '/checkout',
	availability: 'available',
	trusted: true,
} as const;
const task: LocalTask = {
	id: 'task',
	projectId: project.id,
	root: project.canonicalRoot,
	threadId: 'last-run',
	text: 'Review changes',
	due: 100,
	interval: 3600000,
	status: 'approved',
};

test('DEC-58: a thread only shows its own latest run in the approved folder', t => {
	const tasks = [
		task,
		{...task, threadId: undefined},
		{...task, root: '/relocated'},
		{...task, projectId: 'other'},
	];
	t.deepEqual(projectTasks(tasks, project), tasks.slice(0, 2));
	t.deepEqual(projectTasks(tasks, project, 'last-run'), [task]);
	t.deepEqual(projectTasks(tasks, project, 'other-chat'), []);
});

test('a stale review, pause or removal cannot replace a claimed or newer run', t => {
	const running = claimDue([task], [project], {}, 100);
	t.is(running[0].status, 'running');
	t.is(running[0].threadId, undefined);
	const paused = {...task, status: 'paused'} as const;
	t.is(reviseTask(running, task, paused), running);
	t.is(reviseTask(running, task, null), running);
	t.is(reviseTask(running, running[0], paused), running);
	const next = [settleTask(running[0], true, 200)];
	t.is(reviseTask(next, task, {...task, due: 300}), next);
	t.is(next[0].due, 200 + task.interval);
});

test('DEC-58: a pending run keeps the last chat link but cannot cancel that chat', t => {
	const [pending] = claimDue([task], [project], {}, 100);
	t.is(pending.threadId, undefined);
	t.deepEqual(projectTasks([pending], project, 'last-run'), [pending]);
	const failed = settleTask(pending, false, 200);
	t.is(failed.threadId, 'last-run');
	const next = {...pending, threadId: 'next-run'};
	t.deepEqual(projectTasks([next], project, 'last-run'), []);
	t.deepEqual(projectTasks([next], project, 'next-run'), [next]);
	t.is(settleTask(next, true, 200).threadId, 'next-run');
});

test('paused plans wait for approval; bringing a run forward still checks trust and activity', t => {
	const paused = {...task, status: 'paused'} as const;
	const tasks = reviseTask([task], task, paused);
	t.is(claimDue(tasks, [project], {}, 101), tasks);
	const approved = reviseTask(tasks, paused, {...task, due: 10});
	for (const change of [{trusted: false}, {canonicalRoot: '/different'}]) {
		t.is(
			claimDue(approved, [{...project, ...change}], {}, 10)[0].status,
			'paused',
		);
	}
	const busy = {project: {status: 'needs-approval', sequence: 1}} as const;
	t.is(claimDue(approved, [project], busy, 10), approved);
	const [run] = claimDue(approved, [project], {}, 10);
	t.is(run.status, 'running');
	t.is(settleTask(run, false, 20).status, 'failed');
});
