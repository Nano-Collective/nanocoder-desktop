import test from 'ava';
import {
	BrowserController,
	type BrowserState,
} from '@/renderer/browser-controller';
import {defaultWorkspaceSettings} from '@/renderer/settings-controller';
import {
	BROWSER_URL_LIMIT,
	type BrowserApi,
	BrowserBounds,
	BrowserEvent,
	type BrowserFindRequest,
	BrowserProfileList,
	BrowserSnapshot,
} from '@/shared/browser';
import type {DesktopSettings, IpcResult} from '@/shared/ipc';

function snapshot(
	projectId = 'one',
	sequence = 1,
	extra: Partial<BrowserSnapshot> = {},
): BrowserSnapshot {
	return {
		projectId,
		sequence,
		status: 'closed',
		findTarget: null,
		url: null,
		title: null,
		origin: null,
		security: null,
		canGoBack: false,
		canGoForward: false,
		blocked: null,
		downloads: [],
		reason: null,
		agent: {paused: false, busy: false, activity: [], sites: []},
		...extra,
	};
}

const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});

function fixture(
	overrides: {
		get?: BrowserApi['get'];
		open?: BrowserApi['open'];
		navigate?: BrowserApi['navigate'];
		setProfile?: BrowserApi['setProfile'];
		publicSites?: boolean;
		nanocoderBrowser?: boolean;
	} = {},
) {
	const calls: string[] = [];
	const boundsSent: Array<BrowserBounds | null> = [];
	const findSent: BrowserFindRequest[] = [];
	const settings = {
		...defaultWorkspaceSettings,
		publicBrowsingEnabled: overrides.publicSites ?? false,
		nanocoderBrowserEnabled: overrides.nanocoderBrowser ?? false,
	};
	const list: BrowserProfileList = {profiles: [], current: 'project'};
	const sites = ['https://docs.example.com', 'https://api.example.com'];
	let agentSequence = 10;
	let listener!: (event: BrowserEvent) => void;
	let unsubscribed = 0;
	const bridge = {
		browser: {
			get: overrides.get ?? (async ({projectId}) => ok(snapshot(projectId, 2))),
			open:
				overrides.open ??
				(async ({projectId, url}) => {
					calls.push(`open ${url}`);
					return ok(snapshot(projectId, 3, {status: 'ready', url}));
				}),
			navigate:
				overrides.navigate ??
				(async ({projectId, action}) => {
					calls.push(action);
					return ok(snapshot(projectId, 4));
				}),
			setBounds: async ({bounds}) => {
				boundsSent.push(bounds);
				return ok(null);
			},
			find: async request => {
				findSent.push(request);
				return ok(null);
			},
			tab: async ({projectId, id}) => ok(snapshot(projectId, 1, {tabId: id})),
			close: async ({projectId}) => ok(snapshot(projectId, 5)),
			profiles: async () => ok({...list, profiles: [...list.profiles]}),
			setProfile:
				overrides.setProfile ??
				(async ({projectId, profile}) => {
					calls.push(`profile ${profile}`);
					list.current = profile;
					return ok(snapshot(projectId, 6));
				}),
			createProfile: async ({name}) => {
				calls.push(`create ${name}`);
				list.profiles.push({id: `id-${name}`, name});
				return ok({...list, profiles: [...list.profiles]});
			},
			deleteProfile: async ({id}) => {
				calls.push(`delete ${id}`);
				list.profiles = list.profiles.filter(entry => entry.id !== id);
				list.current = 'project';
				return ok({...list, profiles: [...list.profiles]});
			},
			clearData: async ({projectId, profile}) => {
				calls.push(`clear ${profile}`);
				return ok(snapshot(projectId, 7));
			},
			openExternal: async () => {
				calls.push('external');
				return ok({opened: true});
			},
			setAgentPaused: async ({projectId, paused}) => {
				calls.push(`paused ${paused}`);
				return ok(
					snapshot(projectId, ++agentSequence, {
						agent: {paused, busy: false, activity: [], sites: []},
					}),
				);
			},
			interruptAgent: async ({projectId}) => {
				calls.push('interrupt');
				return ok(snapshot(projectId, ++agentSequence));
			},
			forgetSite: async ({projectId, origin}) => {
				calls.push(`forget ${origin}`);
				sites.splice(sites.indexOf(origin), 1);
				return ok(
					snapshot(projectId, ++agentSequence, {
						agent: {
							paused: false,
							busy: false,
							activity: [],
							sites: [...sites],
						},
					}),
				);
			},
			onEvent: next => {
				listener = next;
				return () => {
					unsubscribed++;
				};
			},
			onRegionFocus: () => () => {},
		} satisfies BrowserApi,
		getSettings: async () => ok(settings),
		updateSettings: async ({patch}: {patch: Partial<DesktopSettings>}) => {
			calls.push(`settings ${JSON.stringify(patch)}`);
			Object.assign(settings, patch);
			return ok(settings);
		},
	};
	const states: BrowserState[] = [];
	const controller = new BrowserController(bridge, state => states.push(state));
	return {
		bridge,
		controller,
		calls,
		boundsSent,
		findSent,
		states,
		emit: (event: BrowserEvent) => listener(event),
		unsubscribed: () => unsubscribed,
	};
}

test('BRW-02 switching tabs keeps the pending project profile list', async t => {
	const f = fixture();
	const initial = f.controller.select('one');
	f.controller.selectTab('browser:2');
	await initial;
	t.is(f.controller.getState().profiles?.current, 'project');
	t.is(f.controller.getState().snapshot?.tabId, 'browser:2');
});

test('BRW-05 the profile list loads with the project and follows each change the user makes', async t => {
	const f = fixture();
	await f.controller.select('one');
	t.deepEqual(f.controller.getState().profiles, {
		profiles: [],
		current: 'project',
	});
	t.true(await f.controller.createProfile('Docs'));
	t.deepEqual(f.controller.getState().profiles?.profiles, [
		{id: 'id-Docs', name: 'Docs'},
	]);
	t.true(await f.controller.setProfile('id-Docs'));
	t.is(f.controller.getState().profiles?.current, 'id-Docs');
	t.true(await f.controller.deleteProfile('id-Docs'));
	t.deepEqual(f.controller.getState().profiles, {
		profiles: [],
		current: 'project',
	});
	t.deepEqual(f.calls, ['create Docs', 'profile id-Docs', 'delete id-Docs']);
});

test('BRW-18 the Nanocoder browser setting is read with the project and saved on its own', async t => {
	const f = fixture({nanocoderBrowser: true});
	await f.controller.select('one');
	t.true(f.controller.getState().nanocoderBrowser);
	t.true(await f.controller.setNanocoderBrowser(false));
	t.deepEqual(f.calls, ['settings {"nanocoderBrowserEnabled":false}']);
	t.false(f.controller.getState().nanocoderBrowser);
	t.false(f.controller.getState().publicSites);
});

test('BRW-18 the Nanocoder browser starts off until settings say otherwise', async t => {
	const f = fixture();
	t.false(f.controller.getState().nanocoderBrowser);
	await f.controller.select('one');
	t.false(f.controller.getState().nanocoderBrowser);
});

test('BRW-14 taking control and letting the agent continue go through main and show its answer', async t => {
	const f = fixture();
	await f.controller.select('one');
	t.true(await f.controller.setAgentPaused(true));
	t.true(f.controller.getState().snapshot?.agent.paused);
	t.true(await f.controller.setAgentPaused(false));
	t.false(f.controller.getState().snapshot?.agent.paused);
	t.true(await f.controller.interruptAgent());
	t.deepEqual(f.calls, ['paused true', 'paused false', 'interrupt']);
});

test('DEC-50 forgetting an always-allowed site goes through main and shows its answer', async t => {
	const f = fixture();
	await f.controller.select('one');
	t.true(await f.controller.forgetSite('https://docs.example.com'));
	t.deepEqual(f.controller.getState().snapshot?.agent.sites, [
		'https://api.example.com',
	]);
	t.deepEqual(f.calls, ['forget https://docs.example.com']);
});

test('BRW-14 agent controls do nothing without a project', async t => {
	const f = fixture();
	t.false(await f.controller.setAgentPaused(true));
	t.false(await f.controller.interruptAgent());
	t.false(await f.controller.forgetSite('https://docs.example.com'));
	t.deepEqual(f.calls, []);
});

test('BRW-02 an address over the URL limit shows a clear message', async t => {
	const f = fixture();
	await f.controller.select('one');
	// BROWSER_URL_LIMIT is 2_048
	const longUrl = 'http://localhost:3000/' + 'a'.repeat(BROWSER_URL_LIMIT);
	t.false(await f.controller.open(longUrl));
	t.is(
		f.controller.getState().error,
		`The address is too long. Use up to ${BROWSER_URL_LIMIT} characters.`,
	);
	t.deepEqual(f.calls, []);
});
