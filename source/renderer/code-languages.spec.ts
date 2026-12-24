import test from 'ava';
import {type LanguageKey, loadLanguage} from '@/renderer/code-languages';

test('FILE-04 every language key loads its own CodeMirror language', async t => {
	const keys: LanguageKey[] = [
		'javascript',
		'typescript',
		'jsx',
		'tsx',
		'json',
		'markdown',
		'css',
		'html',
		'python',
		'yaml',
		'rust',
		'go',
		'cpp',
		'java',
		'sql',
		'xml',
		'ruby',
		'shell',
		'swift',
		'kotlin',
	];
	for (const key of keys) t.truthy(await loadLanguage(key), key);
});
