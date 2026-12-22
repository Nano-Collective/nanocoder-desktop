import test from 'ava';
import {
	type FilesBridge,
	FilesController,
	type FilesState,
	flattenTree,
} from '@/renderer/files-controller';
import type {
	FileEntry,
	FileListing,
	FilePreview,
	FilesEvent,
} from '@/shared/files';
import type {IpcResult} from '@/shared/ipc';

const entry = (
	name: string,
	kind: FileEntry['kind'] = 'file',
	extra: Partial<FileEntry> = {},
): FileEntry => ({
	name,
	kind,
	link: 'none',
	size: kind === 'file' ? 10 : null,
	unreadable: false,
	ignored: false,
	mark: null,
	...extra,
});

const listing = (
	path: string,
	entries: FileEntry[],
	extra: Partial<FileListing> = {},
): FileListing => ({
	path,
	entries,
	notShown: 0,
	incomplete: false,
	watch: 'active',
	...extra,
});

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const fail = (
	code: 'NOT_FOUND' | 'DENIED',
	message: string,
): IpcResult<never> => ({
	ok: false,
	error: {code, message, retryable: false},
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

function fixture(
	tree: Record<string, FileListing | IpcResult<FileListing>>,
	options: {
		save?: FilesBridge['save'];
		confirm?: (path: string) => boolean;
	} = {},
) {
	const calls: string[] = [];
	const gates = new Map<
		string,
		ReturnType<typeof deferred<IpcResult<FileListing>>>
	>();
	let listener: ((event: FilesEvent) => void) | undefined;
	const states: FilesState[] = [];
	const previews = new Map<
		string,
		IpcResult<FilePreview> | ReturnType<typeof deferred<IpcResult<FilePreview>>>
	>();
	const controller = new FilesController(
		{
			list: async ({path}) => {
				calls.push(`list:${path}`);
				const gate = gates.get(path);
				if (gate) {
					// Each gate holds back exactly one call.
					gates.delete(path);
					return gate.promise;
				}
				const value = tree[path];
				if (!value) return fail('NOT_FOUND', 'gone');
				return 'ok' in value ? value : ok(value);
			},
			preview: async ({path}) => {
				calls.push(`preview:${path}`);
				const value = previews.get(path);
				if (value && 'promise' in value) return value.promise;
				return value ?? fail('NOT_FOUND', 'gone');
			},
			save: options.save,
			onEvent: next => {
				listener = next;
				return () => {
					listener = undefined;
				};
			},
		},
		state => states.push(state),
		options.confirm,
	);
	const flush = () => new Promise<void>(resolve => setImmediate(resolve));
	return {
		controller,
		calls,
		gates,
		previews,
		states,
		flush,
		emit: (event: FilesEvent) => listener?.(event),
		listening: () => listener !== undefined,
		tree,
	};
}

const text = (
	path: string,
	body: string,
): Extract<FilePreview, {kind: 'text'}> => ({
	path,
	name: path.split('/').at(-1) ?? path,
	size: body.length,
	modified: 1,
	version: 'a'.repeat(64),
	kind: 'text',
	text: body,
	encoding: 'utf-8',
	highlight: true,
});

test('FILE-05 refresh drops a folder that no longer exists and keeps the rest', async t => {
	const f = fixture({
		'': listing('', [entry('src', 'directory'), entry('lib', 'directory')]),
		src: listing('src', [entry('a.ts')]),
		lib: listing('lib', [entry('b.ts')]),
	});
	f.controller.select('p');
	f.controller.toggle('src');
	f.controller.toggle('lib');
	await f.flush();
	delete f.tree.lib;
	await f.controller.refresh();
	t.deepEqual(f.controller.getState().expanded, ['src']);
	t.false('lib' in f.controller.getState().directories);
});

test('FILE-01 a listing that fails keeps the earlier rows and says why', async t => {
	const f = fixture({'': listing('', [entry('a.ts')])});
	f.controller.select('p');
	await f.flush();
	f.tree[''] = fail('DENIED', 'That folder cannot be read');
	await f.controller.refresh();
	const rows = flattenTree(f.controller.getState());
	t.deepEqual(
		rows.map(row => row.type),
		['entry', 'notice'],
	);
	t.is(rows[1].type === 'notice' && rows[1].text, 'That folder cannot be read');
});

test('FILE-13 a change on disk does not replace unsaved edits', async t => {
	const f = fixture({'': listing('', [entry('a.ts')])});
	f.previews.set('a.ts', ok(text('a.ts', 'one')));
	f.controller.select('p');
	await f.flush();
	await f.controller.open('a.ts');
	f.controller.edit(true);
	f.previews.set('a.ts', ok(text('a.ts', 'two')));
	f.emit({type: 'changed', projectId: 'p', directories: [''], overflow: false});
	await f.flush();
	const preview = f.controller.getState().preview;
	t.true(preview?.dirty);
	t.is(preview?.value?.kind === 'text' && preview.value.text, 'one');
});

test('FILE-13 a reload keeps the open file shown instead of a loading state', async t => {
	const f = fixture({'': listing('', [entry('a.ts')])});
	f.previews.set('a.ts', ok(text('a.ts', 'one')));
	f.controller.select('p');
	await f.flush();
	await f.controller.open('a.ts');
	const before = f.controller.getState().preview?.openRevision;
	const gate = deferred<IpcResult<FilePreview>>();
	f.previews.set('a.ts', gate);
	f.emit({type: 'changed', projectId: 'p', directories: [''], overflow: false});
	await f.flush();
	t.is(f.controller.getState().preview?.status, 'ready');
	gate.resolve(ok(text('a.ts', 'two')));
	await f.flush();
	const preview = f.controller.getState().preview;
	t.is(preview?.value?.kind === 'text' && preview.value.text, 'two');
	t.is(preview?.openRevision, before);
});

test('FILE-13 leaving a file with unsaved edits asks first and stays when refused', async t => {
	let answer = false;
	const asked: string[] = [];
	const f = fixture(
		{'': listing('', [entry('a.ts'), entry('b.ts')])},
		{confirm: path => (asked.push(path), answer)},
	);
	f.previews.set('a.ts', ok(text('a.ts', 'one')));
	f.previews.set('b.ts', ok(text('b.ts', 'bee')));
	f.controller.select('p');
	await f.flush();
	await f.controller.open('a.ts');
	f.controller.edit(true);
	await f.controller.open('b.ts');
	t.false(f.controller.closePreview());
	t.is(f.controller.getState().preview?.path, 'a.ts');
	t.deepEqual(asked, ['a.ts', 'a.ts']);
	answer = true;
	await f.controller.open('b.ts');
	t.is(f.controller.getState().preview?.path, 'b.ts');
});

test('FILE-13 confirmDiscardPreview prompts only when dirty and keeps the preview open', async t => {
	let answer = false;
	const asked: string[] = [];
	const f = fixture(
		{'': listing('', [entry('a.ts')])},
		{confirm: path => (asked.push(path), answer)},
	);
	f.previews.set('a.ts', ok(text('a.ts', 'one')));
	f.controller.select('p');
	await f.flush();
	t.true(f.controller.confirmDiscardPreview());
	await f.controller.open('a.ts');
	t.true(f.controller.confirmDiscardPreview());
	t.deepEqual(asked, []);
	f.controller.edit(true);
	t.false(f.controller.confirmDiscardPreview());
	t.is(f.controller.getState().preview?.path, 'a.ts');
	answer = true;
	t.true(f.controller.confirmDiscardPreview());
	t.is(f.controller.getState().preview?.path, 'a.ts');
	t.deepEqual(asked, ['a.ts', 'a.ts']);
});

test('FILE-13 a save sends the version that was read and shows a refusal', async t => {
	const sent: unknown[] = [];
	let result: IpcResult<FilePreview> = fail('DENIED', 'changed on disk');
	const f = fixture(
		{'': listing('', [entry('a.ts')])},
		{save: async request => (sent.push(request), result)},
	);
	const read = text('a.ts', 'one');
	f.previews.set('a.ts', ok(read));
	f.controller.select('p');
	await f.flush();
	await f.controller.open('a.ts');
	f.controller.edit(true);
	t.false(await f.controller.save('mine'));
	t.deepEqual(sent, [
		{
			projectId: 'p',
			path: 'a.ts',
			text: 'mine',
			expected: {
				size: read.size,
				modified: read.modified,
				version: read.version,
			},
		},
	]);
	t.is(f.controller.getState().preview?.saveError, 'changed on disk');
	t.true(f.controller.getState().preview?.dirty);
	result = ok(text('a.ts', 'mine'));
	t.true(await f.controller.save('mine'));
	const preview = f.controller.getState().preview;
	t.is(preview?.saveError, null);
	t.is(preview?.value?.kind === 'text' && preview.value.text, 'mine');
});
