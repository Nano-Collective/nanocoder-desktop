import path from 'node:path';
import test from 'ava';
import {
	captureTerminalProcesses,
	terminateTree,
} from '@/main/terminal/process-tree';

test('SEC-05 teardown refuses invalid or main-process IDs and project-owned system utilities', async t => {
	for (const pid of [0, 1, -1, Number.NaN, process.pid]) {
		await t.throwsAsync(terminateTree(pid, []), {
			message: 'Invalid terminal process',
		});
	}
	const root = path.parse(process.execPath).root;
	await t.throwsAsync(terminateTree(987_654_321, [root]), {
		message: 'Unsafe system executable',
	});
	if (process.platform !== 'win32') {
		await t.throwsAsync(
			captureTerminalProcesses(987_654_321, [root], '/dev/ttys123'),
			{message: 'Unsafe system executable'},
		);
	}
});

test('SEC-05 POSIX ownership refuses a missing or malformed terminal identity', async t => {
	if (process.platform === 'win32') {
		t.pass();
		return;
	}
	for (const terminal of [undefined, '?', '/dev/../ttys123', 'not-a-tty']) {
		await t.throwsAsync(captureTerminalProcesses(10, [], terminal), {
			message: 'Invalid terminal identity',
		});
	}
});
