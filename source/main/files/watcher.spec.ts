import test from 'ava';
import {
	type WatchChange,
	type WatchListener,
	WatchManager,
} from '@/main/files/watcher';

function fixture() {
	const changes: Array<{projectId: string; change: WatchChange}> = [];
	const limits: string[] = [];
	const watches: Array<{
		root: string;
		emit: WatchListener;
		fail(error: Error): void;
		closed: boolean;
	}> = [];
	const timers = new Map<number, () => void>();
	let next = 0;
	let throwOnWatch: Error | undefined;
	const manager = new WatchManager({
		debounceMs: 300,
		maxDirectories: 3,
		onChange: (projectId, change) => changes.push({projectId, change}),
		onLimit: projectId => limits.push(projectId),
		schedule: {
			set: callback => {
				timers.set(++next, callback);
				return next;
			},
			clear: handle => timers.delete(handle as number),
		},
		watch: (root, listener, failed) => {
			if (throwOnWatch) throw throwOnWatch;
			const watch = {
				root,
				emit: listener,
				fail: failed,
				closed: false,
				close() {
					this.closed = true;
				},
			};
			watches.push(watch);
			return watch;
		},
	});
	return {
		manager,
		changes,
		limits,
		watches,
		timers,
		fire: () => {
			for (const [id, callback] of [...timers]) {
				timers.delete(id);
				callback();
			}
		},
		failStart: (error: Error) => {
			throwOnWatch = error;
		},
	};
}

test('FILE-05 a burst of events becomes one change naming each directory once', t => {
	const f = fixture();
	t.is(f.manager.ensure('p', '/work/app'), 'active');
	const [watch] = f.watches;
	watch.emit('change', 'src/a.ts');
	watch.emit('rename', 'src/b.ts');
	watch.emit('change', 'README.md');
	watch.emit('change', 'src\\lib\\c.ts');
	t.is(f.timers.size, 1);
	t.deepEqual(f.changes, []);
	f.fire();
	t.is(f.changes.length, 1);
	t.deepEqual(f.changes[0], {
		projectId: 'p',
		change: {directories: ['', 'src', 'src/lib'], overflow: false, git: false},
	});
});

test('FILE-05 GIT-06 only Git state files inside .git count, and node_modules is ignored', t => {
	const f = fixture();
	f.manager.ensure('p', '/work/app');
	const [watch] = f.watches;
	for (const name of [
		'.git/objects/ab/cdef',
		'.git/logs/HEAD',
		'.git/index.lock',
		'node_modules/pkg/index.js',
		'web/node_modules/x/y.js',
	])
		watch.emit('change', name);
	t.is(f.timers.size, 0);
	watch.emit('change', '.git/HEAD');
	f.fire();
	t.deepEqual(f.changes[0].change, {
		directories: [],
		overflow: false,
		git: true,
	});
	watch.emit('change', '.git/refs/heads/main');
	f.fire();
	t.true(f.changes[1].change.git);
	watch.emit('change', '.git/index');
	watch.emit('change', 'a.txt');
	f.fire();
	t.deepEqual(f.changes[2].change, {
		directories: [''],
		overflow: false,
		git: true,
	});
});
