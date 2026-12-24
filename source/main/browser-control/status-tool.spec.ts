import test from 'ava';
import {browserStatusTool} from '@/main/browser-control/status-tool';
import type {BrowserSnapshot} from '@/shared/browser';

const run = async (snapshot: BrowserSnapshot | null) => {
	const asked: string[] = [];
	const tool = browserStatusTool(projectId => {
		asked.push(projectId);
		return snapshot;
	});
	return {
		result: await tool.call(
			{projectId: 'project-a', sessionId: 's1'},
			{} as never,
		),
		asked,
		tool,
	};
};

test('is a read-only, argument-free tool with a name that cannot clash with the built-in browser tool (ACP-22 DEC-50)', async t => {
	const {tool} = await run(null);
	t.is(tool.name, 'desktop_browser_status');
	t.true(tool.readOnly);
	t.regex(tool.description, /in-app browser/);
	t.regex(tool.description, /untrusted/);
});
