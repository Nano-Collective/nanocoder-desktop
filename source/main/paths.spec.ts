import test from 'ava';
import {isInside} from '@/main/paths';

test('Windows drive, UNC root and separator boundaries never cross', t => {
	const root = 'C:\\a\\project';
	for (const child of [
		'C:\\a\\project',
		'C:\\a\\project\\..tools\\node',
		'c:/a/project/..tools/nanocoder/dist/cli.js',
	])
		t.true(isInside(child, [root], 'win32'), child);
	for (const child of [
		'C:\\a\\project\\..',
		'C:\\a\\project\\..\\x',
		'C:\\a\\project-other\\node',
		'D:\\a\\project\\node',
		'\\a\\project\\node',
		'C:a\\project\\node',
		'\\\\server\\share\\a\\project\\node',
	])
		t.false(isInside(child, [root], 'win32'), child);
	t.true(
		isInside(
			'\\\\server\\share\\project\\..tools\\node',
			['\\\\server\\share\\project'],
			'win32',
		),
	);
	t.false(
		isInside(
			'\\\\server\\other\\project\\node',
			['\\\\server\\share\\project'],
			'win32',
		),
	);
	t.false(
		isInside(
			'\\\\other\\share\\project\\node',
			['\\\\server\\share\\project'],
			'win32',
		),
	);
});
