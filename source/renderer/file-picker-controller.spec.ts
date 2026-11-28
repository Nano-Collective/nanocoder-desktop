import test from 'ava';
import {
	canTriggerFilePicker,
	FilePickerController,
	type FilePickerState,
	formatTruncationNotice,
} from '@/renderer/file-picker-controller';
import type {FileSearchResult} from '@/shared/files';
import type {IpcResult} from '@/shared/ipc';

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const fail = (message: string): IpcResult<never> => ({
	ok: false,
	error: {code: 'UNAVAILABLE', message, retryable: false},
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

function fixture() {
	const calls: Array<{projectId: string; query: string}> = [];
	const gates: Array<ReturnType<typeof deferred<IpcResult<FileSearchResult>>>> =
		[];
	const states: FilePickerState[] = [];
	let answer: IpcResult<FileSearchResult> = ok({
		entries: [],
		truncated: false,
		reasons: [],
	});
	const controller = new FilePickerController(
		{
			search: async request => {
				calls.push(request);
				const gate = gates.shift();
				if (gate) return gate.promise;
				return answer;
			},
		},
		state => states.push(state),
		// Immediate schedule for deterministic unit tests.
		callback => {
			callback();
			return () => {};
		},
	);
	const flush = () => new Promise<void>(resolve => setImmediate(resolve));
	return {
		controller,
		calls,
		gates,
		states,
		flush,
		setAnswer(next: IpcResult<FileSearchResult>) {
			answer = next;
		},
	};
}

test('FILE-01 file picker searches current project, moves selection and drops stale responses', async t => {
	const f = fixture();
	f.controller.setProject('p1');
	const slow = deferred<IpcResult<FileSearchResult>>();
	const fast = deferred<IpcResult<FileSearchResult>>();
	f.gates.push(slow, fast);

	f.controller.open();
	f.controller.setQuery('app');
	fast.resolve(
		ok({
			entries: [
				{path: 'src/app.tsx', name: 'app.tsx'},
				{path: 'src/app-shell.tsx', name: 'app-shell.tsx'},
			],
			truncated: false,
			reasons: [],
		}),
	);
	await f.flush();
	t.deepEqual(
		f.controller.getState().entries.map(entry => entry.path),
		['src/app.tsx', 'src/app-shell.tsx'],
	);

	// The slower earlier response must never overwrite the newer query's results.
	slow.resolve(
		ok({
			entries: [{path: 'stale.ts', name: 'stale.ts'}],
			truncated: false,
			reasons: [],
		}),
	);
	await f.flush();
	t.deepEqual(
		f.controller.getState().entries.map(entry => entry.path),
		['src/app.tsx', 'src/app-shell.tsx'],
	);

	t.is(f.controller.selectedEntry()?.path, 'src/app.tsx');
	f.controller.move(1);
	t.is(f.controller.selectedEntry()?.path, 'src/app-shell.tsx');
	f.controller.move(1);
	t.is(f.controller.selectedEntry()?.path, 'src/app.tsx');
	f.controller.move('end');
	t.is(f.controller.selectedEntry()?.path, 'src/app-shell.tsx');
	f.controller.move('home');
	t.is(f.controller.selectedEntry()?.path, 'src/app.tsx');
});

test('FILE-01 switching projects or closing invalidates in-flight searches', async t => {
	const f = fixture();
	f.controller.setProject('p1');
	const pending = deferred<IpcResult<FileSearchResult>>();
	f.gates.push(pending);
	f.controller.open();

	f.controller.setProject('p2');
	pending.resolve(
		ok({
			entries: [{path: 'old-project.ts', name: 'old-project.ts'}],
			truncated: false,
			reasons: [],
		}),
	);
	await f.flush();
	t.is(f.controller.getState().projectId, 'p2');
	t.false(f.controller.getState().open);
	t.deepEqual(f.controller.getState().entries, []);

	// Closing also drops any late response.
	const late = deferred<IpcResult<FileSearchResult>>();
	f.gates.push(late);
	f.controller.open();
	f.controller.close();
	late.resolve(fail('late error'));
	await f.flush();
	t.is(f.controller.getState().error, null);
	t.false(f.controller.getState().open);
});

test('FILE-01 truncation notice names directory caps and other bounds honestly', t => {
	t.is(formatTruncationNotice([]), null);
	const dirNotice = formatTruncationNotice(['directory-cap']);
	t.truthy(dirNotice);
	t.true(dirNotice?.includes('directory listing limit'));
	const combined = formatTruncationNotice(['result-limit', 'directory-cap']);
	t.true(combined?.includes('first 200 matches'));
	t.true(combined?.includes('directory listing limit'));
});

test('TERM-01 Cmd/Ctrl+P does nothing while terminal owns input, modal is open, or project is untrusted', t => {
	t.true(
		canTriggerFilePicker({
			modalOpen: false,
			inTerminal: false,
			hasTrustedProject: true,
		}),
	);
	t.false(
		canTriggerFilePicker({
			modalOpen: false,
			inTerminal: true,
			hasTrustedProject: true,
		}),
	);
	t.false(
		canTriggerFilePicker({
			modalOpen: true,
			inTerminal: false,
			hasTrustedProject: true,
		}),
	);
	t.false(
		canTriggerFilePicker({
			modalOpen: false,
			inTerminal: false,
			hasTrustedProject: false,
		}),
	);
});
