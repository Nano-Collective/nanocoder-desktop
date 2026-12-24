import path from 'node:path';
import test from 'ava';
import {resolveAppIconPath} from './app-icon';

const root = path.resolve(import.meta.dirname, '../..');

test('the icon resolves from development output and packaged resources', t => {
	const resourcesPath = path.join(root, 'Packaged App', 'resources');
	t.is(
		resolveAppIconPath({
			isPackaged: true,
			resourcesPath,
			mainDirectory: path.join(resourcesPath, 'app.asar', 'out', 'main'),
		}),
		path.join(resourcesPath, 'app-icon.png'),
	);
	t.is(
		resolveAppIconPath({
			isPackaged: false,
			resourcesPath,
			mainDirectory: path.join(root, 'out', 'main'),
		}),
		path.join(root, 'build', 'icon.png'),
	);
});
