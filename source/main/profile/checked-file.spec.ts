import {execFileSync} from 'node:child_process';
import {
	appendFileSync,
	lstatSync,
	mkdtempSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type ExecutionContext} from 'ava';
import {readCheckedFile} from '@/main/profile/checked-file';

const posix = process.platform !== 'win32';

function folder(t: ExecutionContext) {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'nd-checked-file-')),
	);
	t.teardown(() => rmSync(root, {recursive: true, force: true}));
	const file = path.join(root, 'image.png');
	writeFileSync(file, 'checked bytes');
	return {root, file};
}

test('DEC-59 a checked regular file is read exactly', async t => {
	const f = folder(t);
	const bytes = await readCheckedFile(f.file, lstatSync(f.file), 1024);
	t.is(bytes?.toString(), 'checked bytes');
	t.is(await readCheckedFile(f.file, lstatSync(f.file), 4), undefined);
});

test('DEC-59 a file replaced or grown after its check is not read', async t => {
	const f = folder(t);
	const checked = lstatSync(f.file);
	const other = path.join(f.root, 'other.png');
	writeFileSync(other, 'checked bytez');
	renameSync(other, f.file);
	t.is(await readCheckedFile(f.file, checked, 1024), undefined);

	const grown = lstatSync(f.file);
	appendFileSync(f.file, '!');
	t.is(await readCheckedFile(f.file, grown, 1024), undefined);
});

test('DEC-59 a link or pipe swapped in after the check is refused without blocking', async t => {
	if (!posix) return t.pass();
	const f = folder(t);
	const checked = lstatSync(f.file);
	const target = path.join(f.root, 'target.png');
	renameSync(f.file, target);
	symlinkSync(target, f.file);
	t.is(await readCheckedFile(f.file, checked, 1024), undefined);

	rmSync(f.file);
	execFileSync('mkfifo', [f.file]);
	t.is(await readCheckedFile(f.file, checked, 1024), undefined);
});
