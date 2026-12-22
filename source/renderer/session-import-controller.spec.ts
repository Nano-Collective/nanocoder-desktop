import test from 'ava';
import {createSessionImports} from '@/renderer/session-import-controller';
import type {DesktopApi} from '@/shared/desktop-api';
import type {DiscoveredSession, IpcResult, ThreadInfo} from '@/shared/ipc';

const candidate = (id = 'saved-a'): DiscoveredSession => ({
	id,
	title: `<script>${id}</script>`,
	sessionCwd: '/fixture/project',
	lastActivityAt: '2026-10-29T12:00:00.000Z',
});
const imported = (projectId: string, sessionId: string): ThreadInfo => ({
	id: 'desktop-thread',
	projectId,
	nanocoderSessionId: sessionId,
	title: 'imported title',
	archiveState: 'active',
	runState: 'ready',
	lastActivityAt: '2026-10-29T12:00:00.000Z',
	sessionCwd: '/fixture/project',
	mode: 'normal',
	viewOnlyReason: null,
});
const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
function fixture() {
	const calls: unknown[] = [];
	const states: unknown[] = [];
	const bridge: Pick<DesktopApi, 'discoverSessions' | 'importSession'> = {
		discoverSessions: async request => {
			calls.push(['discover', request]);
			return ok([candidate()]);
		},
		importSession: async request => {
			calls.push(['import', request]);
			return ok(imported(request.projectId, request.sessionId));
		},
	};
	const model = createSessionImports({
		bridge,
		onChange: state => states.push(state),
	});
	return {bridge, calls, states, model};
}

test('ACP-18 renderer imports only an offered unknown ID through metadata IPC without another discovery or auto-open', async t => {
	const f = fixture();
	await f.model.selectProject('project-a', true);
	t.false(await f.model.importSession('arbitrary'));
	t.true(await f.model.importSession('saved-a'));
	t.deepEqual(f.calls, [
		['discover', {projectId: 'project-a'}],
		['import', {projectId: 'project-a', sessionId: 'saved-a'}],
	]);
	t.deepEqual(f.model.getState().sessions, []);
	t.is(f.model.getState().importing, null);
	t.false(await f.model.importSession('saved-a'));
});
