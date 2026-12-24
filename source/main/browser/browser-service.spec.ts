import test, {type ExecutionContext} from 'ava';
import {type AgentPolicy, AgentRefusal} from '@/main/browser/agent-policy';
import type {BrowserDownloadItem} from '@/main/browser/browser-service';
import {
	BrowserService,
	type BrowserViewHooks,
} from '@/main/browser/browser-service';
import {BrowserTabs} from '@/main/browser/browser-tabs';
import {browserPartition} from '@/main/browser/profile';
import {BrowserProfiles, type ProfileData} from '@/main/browser/profiles';
import {SiteAccess} from '@/main/browser/site-access';
import type {BrowserBounds, BrowserEvent} from '@/shared/browser';

const first = '4f6c1f0e-3a55-4a0b-9d1e-0a2b3c4d5e6f';
const second = '9b1d2c3e-4f50-4a6b-8c7d-1e2f3a4b5c6d';

interface FakeView {
	driven: string[];
	partition: string;
	hooks: BrowserViewHooks;
	loads: string[];
	calls: string[];
	bounds: Array<BrowserBounds | null>;
	findCalls: Array<{query: string; action: 'start' | 'next' | 'previous'}>;
	destroyed: number;
	finish(): void;
	abort(): void;
	fail(): void;
}

function fixture(
	t: ExecutionContext,
	options: {
		failCreate?: boolean;
		commitLoads?: boolean;
		publicSites?: boolean;
		delay?: (ms: number) => Promise<void>;
		policy?: AgentPolicy;
		now?: () => number;
	} = {},
) {
	const events: BrowserEvent[] = [];
	const views: FakeView[] = [];
	const settings = {
		publicSites: options.publicSites ?? false,
		approveExternal: true,
	};
	const profileData: ProfileData = {profiles: [], assignments: {}};
	const cleared: string[] = [];
	const external: string[] = [];
	const profiles = new BrowserProfiles({
		get: () => structuredClone(profileData),
		set: next => {
			profileData.profiles = next.profiles;
			profileData.assignments = next.assignments;
		},
	});
	const history: {back: string | null; forward: string | null} = {
		back: null,
		forward: null,
	};
	let holdLoads = false;
	const config: ConstructorParameters<typeof BrowserService>[0] = {
		project: id =>
			id === first || id === second
				? {id, displayName: `project ${id}`}
				: undefined,
		emit: event => events.push(event),
		publicSites: () => settings.publicSites,
		delay: options.delay ?? (() => Promise.resolve()),
		policy: options.policy,
		now: options.now,
		downloadsPath: () => '/home/user/Downloads',
		profiles,
		clearData: async partition => {
			cleared.push(partition);
		},
		openExternal: async url => {
			external.push(url);
			return settings.approveExternal;
		},
		createView: ({partition, preferences}, hooks) => {
			if (options.failCreate) throw new Error('no window at /secret/path');
			const settled: Array<{
				resolve(outcome: 'loaded' | 'aborted'): void;
				reject(error: Error): void;
			}> = [];
			const view: FakeView = {
				driven: [],
				partition: preferences.partition,
				hooks,
				loads: [],
				calls: [],
				bounds: [],
				findCalls: [],
				destroyed: 0,
				finish: () => settled.shift()?.resolve('loaded'),
				abort: () => settled.shift()?.resolve('aborted'),
				fail: () => settled.shift()?.reject(new Error('net::ERR_FAILED')),
			};
			t.is(partition, preferences.partition);
			views.push(view);
			return {
				load: url => {
					view.loads.push(url);
					if (!holdLoads) {
						if (options.commitLoads)
							hooks.navigated(
								{url, title: '', canGoBack: false, canGoForward: false},
								'document',
							);
						return Promise.resolve('loaded' as const);
					}
					return new Promise<'loaded' | 'aborted'>((resolve, reject) =>
						settled.push({resolve, reject}),
					);
				},
				goBack: () => view.calls.push('back'),
				goForward: () => view.calls.push('forward'),
				peek: action => history[action],
				reload: () => view.calls.push('reload'),
				stop: () => view.calls.push('stop'),
				setBounds: bounds => view.bounds.push(bounds),
				find: (query, action) => view.findCalls.push({query, action}),
				stopFind: () => view.calls.push('stopFind'),
				focusPage: () => view.calls.push('focusPage'),
				still: async () => 'data:image/jpeg;base64,aGk=',
				destroy: () => {
					view.destroyed++;
				},
				driver: {
					run: async code => {
						view.driven.push(`run ${code}`);
						return {code};
					},
					click: async (x, y) => {
						view.driven.push(`click ${x},${y}`);
					},
					insertText: async text => {
						view.driven.push(`insert ${text}`);
					},
					capture: async () => ({
						data: 'aGk=',
						mimeType: 'image/jpeg' as const,
						width: 2,
						height: 1,
					}),
				},
			};
		},
	};
	const service = new BrowserService(config);
	t.teardown(() => service.close());
	return {
		config,
		service,
		events,
		views,
		settings,
		history,
		profiles,
		cleared,
		external,
		hold: () => {
			holdLoads = true;
		},
	};
}

const code = (error: unknown) => (error as {code?: string}).code;

test('#75 SEC-12 only bounded final match metadata for the latest request is emitted', async t => {
	const {service, views, events} = fixture(t, {commitLoads: true});
	const projectId = first;
	service.activate(projectId);
	service.setBounds({projectId, bounds: {x: 0, y: 0, width: 500, height: 300}});
	const {findTarget} = await service.open({
		projectId,
		url: 'http://localhost:3000/',
	});
	const target = findTarget as number;
	service.find({
		projectId,
		target,
		action: 'start',
		query: 'private needle',
		requestId: 11,
	});
	service.find({projectId, target, action: 'next', requestId: 12});
	const result = {
		requestId: 2,
		matches: 2 ** 30,
		activeMatchOrdinal: 2 ** 30,
		finalUpdate: true,
		selectionArea: {x: 5, y: 10, width: 20, height: 10},
		text: 'private page text',
	};
	const {foundInPage} = views[0].hooks;
	const count = events.length;
	foundInPage({...result, requestId: 1});
	foundInPage({...result, finalUpdate: false});
	t.is(events.length, count);
	foundInPage(result);
	t.deepEqual(events.at(-1), {
		type: 'find-result',
		projectId,
		target,
		requestId: 12,
		matches: 100_000,
		activeMatch: 100_000,
	});
	service.find({
		projectId,
		target,
		action: 'start',
		query: 'absent',
		requestId: 13,
	});
	foundInPage({...result, requestId: 3, matches: 0, activeMatchOrdinal: -1});
	t.deepEqual(events.at(-1), {
		type: 'find-result',
		projectId,
		target,
		requestId: 13,
		matches: 0,
		activeMatch: 0,
	});
	t.false(JSON.stringify(events).includes('private'));
	service.find({projectId, target, action: 'stop', focusPage: false});
	foundInPage({...result, requestId: 3});
	t.is(events.length, count + 2);
});

test('BRW-01 a page loads in a view on the active project partition', async t => {
	const f = fixture(t);
	f.service.activate(first);
	const snapshot = await f.service.open({
		projectId: first,
		url: 'http://localhost:5173/',
	});
	t.is(f.views.length, 1);
	t.is(f.views[0].partition, browserPartition(first));
	t.deepEqual(f.views[0].loads, ['http://localhost:5173/']);
	t.is(snapshot.status, 'ready');
	t.is(snapshot.url, 'http://localhost:5173/');
	t.is(snapshot.origin, 'http://localhost:5173');
	t.is(snapshot.security, 'local');
	t.is(snapshot.projectId, first);
});

test('BRW-03 a public URL is refused until public browsing is on, and the refusal is remembered for the panel', async t => {
	const f = fixture(t);
	f.service.activate(first);
	const error = await t.throwsAsync(
		f.service.open({projectId: first, url: 'https://example.com/a'}),
	);
	t.is(code(error), 'DENIED');
	t.is(f.views.length, 0);
	t.like(f.service.get({projectId: first}).blocked, {
		url: 'https://example.com/a',
		reason: 'public-off',
	});
	f.settings.publicSites = true;
	const opened = await f.service.open({
		projectId: first,
		url: 'https://example.com/a',
	});
	t.is(opened.status, 'ready');
	t.is(opened.security, 'secure');
	t.is(opened.blocked, null);
});

test('BRW-03 a private address is refused with public browsing on and says so', async t => {
	const f = fixture(t, {publicSites: true});
	f.service.activate(first);
	const error = await t.throwsAsync(
		f.service.open({projectId: first, url: 'http://192.168.1.1/admin'}),
	);
	t.is(code(error), 'DENIED');
	t.regex((error as Error).message, /private network/);
	t.is(f.views.length, 0);
	t.like(f.service.get({projectId: first}).blocked, {
		url: 'http://192.168.1.1/admin',
		reason: 'private',
	});
});

test('BRW-03 a redirect or link to a private address stops even with public browsing on', async t => {
	const f = fixture(t, {publicSites: true});
	f.hold();
	f.service.activate(first);
	const pending = f.service.open({
		projectId: first,
		url: 'http://localhost:3000/go',
	});
	await Promise.resolve();
	t.true(f.views[0].hooks.allow('https://example.com/next'));
	t.false(f.views[0].hooks.allow('http://169.254.169.254/latest/meta-data/'));
	t.false(f.views[0].hooks.frame('http://10.0.0.5/'));
	f.views[0].fail();
	await t.throwsAsync(pending);
	t.like(f.service.get({projectId: first}).blocked, {
		url: 'http://169.254.169.254/latest/meta-data/',
		reason: 'private',
	});
});

test('BRW-03/SEC-12 a file, script or malformed address never creates a view', async t => {
	const f = fixture(t, {publicSites: true});
	f.service.activate(first);
	for (const url of [
		'file:///etc/passwd',
		'javascript:alert(1)',
		'data:text/html,x',
		'about:blank',
		'ftp://localhost/',
	]) {
		const error = await t.throwsAsync(
			f.service.open({projectId: first, url}),
			undefined,
			url,
		);
		t.is(code(error), 'DENIED', url);
		t.is(f.service.get({projectId: first}).blocked?.reason, 'scheme');
	}
	const invalid = await t.throwsAsync(
		f.service.open({projectId: first, url: 'not a url'}),
	);
	t.is(code(invalid), 'VALIDATION');
	t.is(f.views.length, 0);
});

test('BRW-03 a redirect or link from localhost to a public site stops and is reported while public browsing is off', async t => {
	const f = fixture(t);
	f.hold();
	f.service.activate(first);
	const pending = f.service.open({
		projectId: first,
		url: 'http://localhost:3000/go',
	});
	await Promise.resolve();
	t.true(f.views[0].hooks.allow('http://localhost:3000/next'));
	t.false(f.views[0].hooks.allow('https://example.com/landing'));
	f.views[0].fail();
	const error = await t.throwsAsync(pending);
	t.is(code(error), 'DENIED');
	const snapshot = f.service.get({projectId: first});
	t.is(snapshot.status, 'failed');
	t.like(snapshot.blocked, {
		url: 'https://example.com/landing',
		reason: 'public-off',
	});
});

test('BRW-04 navigation, title and history state come from the view, not the page', async t => {
	const f = fixture(t, {publicSites: true});
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	f.views[0].hooks.navigated({
		url: 'https://example.com/docs?x=1',
		title: 'Docs',
		canGoBack: true,
		canGoForward: false,
	});
	const snapshot = f.service.get({projectId: first});
	t.is(snapshot.url, 'https://example.com/docs?x=1');
	t.is(snapshot.origin, 'https://example.com');
	t.is(snapshot.security, 'secure');
	t.is(snapshot.title, 'Docs');
	t.true(snapshot.canGoBack);
	t.false(snapshot.canGoForward);
});

test('BRW-02 back, forward, reload and stop reach the view of the active project', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	for (const action of ['back', 'forward', 'reload', 'stop'] as const)
		f.service.navigate({projectId: first, action});
	t.deepEqual(f.views[0].calls, ['back', 'forward', 'reload', 'stop']);
});

test('BRW-05 switching project destroys the view and the next project uses its own partition', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	f.service.activate(second);
	t.is(f.views[0].destroyed, 1);
	t.is(f.service.get({projectId: second}).status, 'closed');
	await f.service.open({projectId: second, url: 'http://localhost:3000/'});
	t.is(f.views[1].partition, browserPartition(second));
	t.not(f.views[0].partition, f.views[1].partition);
});

test('SEC-12 after the service is closed nothing can open', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	await f.service.close();
	t.is(f.views[0].destroyed, 1);
	const error = await t.throwsAsync(
		f.service.open({projectId: first, url: 'http://localhost:3000/'}),
	);
	t.is(code(error), 'DENIED');
});

test('BRW-07 a popup is denied by the view and reported as its own kind of refusal', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	f.views[0].hooks.popup('http://localhost:3000/new-window');
	const snapshot = f.service.get({projectId: first});
	t.is(snapshot.status, 'ready');
	t.like(snapshot.blocked, {
		url: 'http://localhost:3000/new-window',
		reason: 'popup',
	});
	f.service.activate(second);
	f.views[0].hooks.popup('http://localhost:3000/late');
	t.is(f.service.get({projectId: second}).blocked, null);
});

function download(url: string, filename: string, total = 100) {
	const state = {
		cancelled: 0,
		destination: undefined as {defaultPath: string; title: string} | undefined,
		progress: undefined as
			| ((received: number, total: number) => void)
			| undefined,
		done: undefined as
			| ((state: 'completed' | 'cancelled' | 'interrupted') => void)
			| undefined,
	};
	const item: BrowserDownloadItem = {
		url,
		filename,
		totalBytes: total,
		setDestination: options => {
			state.destination = options;
		},
		cancel: () => {
			state.cancelled++;
		},
		onProgress: listener => {
			state.progress = listener;
		},
		onDone: listener => {
			state.done = listener;
		},
	};
	return {item, state};
}

test('BRW-06 BRW-03 a download from a refused origin is cancelled before anything is saved and says why', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	for (const url of [
		'https://example.com/a.zip',
		'blob:https://example.com/1234',
		'data:text/plain;base64,AAAA',
		'ftp://localhost/a.zip',
	]) {
		const d = download(url, 'a.zip');
		f.views[0].hooks.download(d.item);
		t.is(d.state.cancelled, 1, url);
		t.is(d.state.destination, undefined, url);
	}
	t.deepEqual(f.service.get({projectId: first}).downloads, []);
	t.is(f.service.get({projectId: first}).blocked?.reason, 'scheme');
	const local = download('blob:http://localhost:3000/abcd', 'made.txt');
	f.views[0].hooks.download(local.item);
	t.is(local.state.cancelled, 0);
	t.is(f.service.get({projectId: first}).downloads.length, 1);
});

test('BRW-08 clearing data wipes only that profile and closes the page that is using it', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	const other = await f.service.clearData({
		projectId: first,
		profile: 'default',
	});
	t.deepEqual(f.cleared, ['persist:browser-default']);
	t.is(other.status, 'ready');
	t.is(f.views[0].destroyed, 0);
	const own = await f.service.clearData({projectId: first, profile: 'project'});
	t.deepEqual(f.cleared, [
		'persist:browser-default',
		`persist:browser-${first}`,
	]);
	t.is(own.status, 'closed');
	t.is(f.views[0].destroyed, 1);
	t.is(
		code(
			await t.throwsAsync(
				f.service.clearData({projectId: first, profile: 'nonsense'}),
			),
		),
		'VALIDATION',
	);
	t.is(
		code(
			await t.throwsAsync(
				f.service.clearData({
					projectId: first,
					profile: '0c7b2a54-1d6e-4f8a-9b3c-5e2d1a0f9c88',
				}),
			),
		),
		'NOT_FOUND',
	);
});

test('BRW-08 removing a profile wipes its data, sends its projects home and closes a page that was using it', async t => {
	const f = fixture(t);
	f.service.activate(first);
	const made = f.service.createProfile({projectId: first, name: 'Docs'});
	const id = made.profiles[0].id;
	f.service.setProfile({projectId: first, profile: id});
	await f.service.open({projectId: first, url: 'http://localhost:3000/'});
	const after = await f.service.deleteProfile({projectId: first, id});
	t.deepEqual(after.profiles, []);
	t.is(after.current, 'project');
	t.deepEqual(f.cleared, [`persist:browser-profile-${id}`]);
	t.is(f.views[0].destroyed, 1);
	t.is(f.service.get({projectId: first}).status, 'closed');
});

test('BRW-09 SEC-16 opening externally uses the address the browser itself holds, only for web pages, and honours a refusal', async t => {
	const f = fixture(t);
	f.service.activate(first);
	t.is(
		code(await t.throwsAsync(f.service.openExternal({projectId: first}))),
		'UNAVAILABLE',
	);
	await f.service.open({projectId: first, url: 'http://localhost:3000/a?b=1'});
	t.deepEqual(await f.service.openExternal({projectId: first}), {opened: true});
	t.deepEqual(f.external, ['http://localhost:3000/a?b=1']);
	f.settings.approveExternal = false;
	t.deepEqual(await f.service.openExternal({projectId: first}), {
		opened: false,
	});
	t.is(
		code(await t.throwsAsync(f.service.openExternal({projectId: second}))),
		'DENIED',
	);
});

test('BRW-10 a page that never committed is not offered to the chat', async t => {
	const f = fixture(t);
	f.service.activate(first);
	await f.service.open({projectId: first, url: 'http://localhost:3000/a'});
	t.is(f.service.currentPage({projectId: first}), null);
});

test('ACP-22 the page for an agent belongs to the active project only, and to nobody after close', async t => {
	const f = fixture(t);
	t.is(f.service.pageFor(first), null);
	f.service.activate(first);
	t.like(f.service.pageFor(first), {projectId: first, status: 'closed'});
	await f.service.open({projectId: first, url: 'http://localhost:5173/'});
	t.like(f.service.pageFor(first), {
		status: 'ready',
		url: 'http://localhost:5173/',
		origin: 'http://localhost:5173',
	});
	t.is(f.service.pageFor(second), null);
	t.is(f.service.pageFor('unknown'), null);
	await f.service.close();
	t.is(f.service.pageFor(first), null);
});

const shown = {x: 0, y: 0, width: 800, height: 600};
const ctx = {projectId: first, sessionId: 's1'};

async function agentReady(
	t: ExecutionContext,
	url = 'http://localhost:5173/',
	options: Parameters<typeof fixture>[1] = {},
) {
	const f = fixture(t, options);
	f.service.activate(first);
	f.service.setBounds({projectId: first, bounds: shown});
	await f.service.open({projectId: first, url});
	return f;
}

const refusal = async (promise: Promise<unknown>) => {
	const error = await promise.then(
		() => undefined,
		(caught: unknown) => caught,
	);
	if (!(error instanceof AgentRefusal))
		throw new Error(`Expected an AgentRefusal, got ${String(error)}`);
	return error.message;
};

// A policy whose answers the test scripts; it records what it was asked.
function scripted(answers: boolean[] = []) {
	const asked: string[] = [];
	const admitted: string[] = [];
	const policy: AgentPolicy = {
		admit: async (_context, url) => {
			admitted.push(url);
			if (!url.startsWith('http://localhost') && !url.startsWith('http://127.'))
				throw new AgentRefusal(`not admitted ${url}`);
		},
		admitted: (_context, url) =>
			url.startsWith('http://localhost') || url.startsWith('https://allowed.'),
		approve: async (_context, title, signal) => {
			asked.push(title);
			if (signal?.aborted) return false;
			return answers.shift() ?? false;
		},
	};
	return {policy, asked, admitted};
}

test('BRW-16 every address the agent opens, goes back to or acts on passes the policy first', async t => {
	const p = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {policy: p.policy});
	t.regex(
		await refusal(f.service.agentOpen(ctx, 'https://example.com/')),
		/not admitted https:\/\/example.com/,
	);
	t.is(f.views[0].loads.length, 1);
	await f.service.agentOpen(ctx, 'http://localhost:5173/b');
	f.history.back = 'https://example.com/';
	t.regex(await refusal(f.service.agentNavigate(ctx, 'back')), /not admitted/);
	await f.service.agentRead(ctx, 'snapshot', async () => 1);
	t.deepEqual(p.admitted, [
		'https://example.com/',
		'http://localhost:5173/b',
		'http://localhost:5173/b',
		'https://example.com/',
		'http://localhost:5173/b',
	]);
});

test('BRW-16 without a policy the agent stays on local addresses, and does not act on a public page the user opened', async t => {
	const f = fixture(t, {publicSites: true});
	f.service.activate(first);
	f.service.setBounds({projectId: first, bounds: shown});
	t.regex(
		await refusal(f.service.agentOpen(ctx, 'https://example.com/')),
		/local addresses/,
	);
	await f.service.open({projectId: first, url: 'https://example.com/'});
	t.regex(
		await refusal(f.service.agentUse(ctx, 'click', async () => 1)),
		/local addresses/,
	);
	t.deepEqual(f.views[0].driven, []);
});

test('BRW-16 during an agent action a page may go only where the policy admits, without the user question', async t => {
	const p = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {policy: p.policy});
	f.settings.publicSites = true;
	const outcome = await f.service.agentUse(ctx, 'click', async () => [
		f.views[0].hooks.allow('https://example.com/next'),
		f.views[0].hooks.allow('https://allowed.example/next'),
	]);
	t.deepEqual(outcome.value, [false, true]);
	t.deepEqual(outcome.cancelled, ['navigation']);
	t.is(f.service.get({projectId: first}).blocked, null);
	t.true(f.views[0].hooks.allow('https://example.com/next'));
});

test('BRW-16 during an agent action a frame loads only where the policy admits', async t => {
	const p = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {policy: p.policy});
	f.settings.publicSites = true;
	const outcome = await f.service.agentUse(ctx, 'click', async () => [
		f.views[0].hooks.frame('https://example.com/ad'),
		f.views[0].hooks.frame('https://allowed.example/widget'),
	]);
	t.deepEqual(outcome.value, [false, true]);
	t.deepEqual(outcome.cancelled, ['navigation']);
	t.true(f.views[0].hooks.frame('https://example.com/ad'));
});

test('BRW-13 during an agent action a request that sends data asks the user, and a refused one is cancelled', async t => {
	const p = scripted([true, false]);
	const f = await agentReady(t, 'http://localhost:5173/', {policy: p.policy});
	const outcome = await f.service.agentUse(ctx, 'click', async () => {
		const {hooks} = f.views[0];
		return Promise.all([
			hooks.request('GET', 'http://localhost:5173/a'),
			hooks.request('POST', 'http://localhost:5173/save'),
			hooks.request('DELETE', 'http://localhost:5173/item'),
		]);
	});
	t.deepEqual(outcome.value, [true, true, false]);
	t.deepEqual(outcome.cancelled, ['request']);
	t.deepEqual(p.asked, [
		"The page wants to send data (POST to http://localhost:5173) after the agent's action. Allow it?",
		"The page wants to send data (DELETE to http://localhost:5173) after the agent's action. Allow it?",
	]);
});

test('BRW-13 a request the page sends shortly after an agent action still asks the user', async t => {
	const p = scripted([false, true]);
	let time = 0;
	const f = await agentReady(t, 'http://localhost:5173/', {
		policy: p.policy,
		now: () => time,
	});
	await f.service.agentUse(ctx, 'click', async () => undefined);
	time = 600;
	t.false(await f.views[0].hooks.request('POST', 'http://localhost:5173/save'));
	time = 4000;
	t.true(await f.views[0].hooks.request('PUT', 'http://localhost:5173/save'));
	t.true(f.views[0].hooks.request('GET', 'http://localhost:5173/a') === true);
	t.is(p.asked.length, 2);
	time = 5001;
	t.true(f.views[0].hooks.request('POST', 'http://localhost:5173/x') === true);
	t.is(p.asked.length, 2);
});

test('BRW-13 an approval asked after the action is cancelled when the user takes control', async t => {
	let signal: AbortSignal | undefined;
	const policy: AgentPolicy = {
		...scripted().policy,
		approve: (_context, _title, given) => {
			signal = given;
			return new Promise(resolve =>
				given?.addEventListener('abort', () => resolve(false)),
			);
		},
	};
	const f = await agentReady(t, 'http://localhost:5173/', {
		policy,
		now: () => 100,
	});
	await f.service.agentUse(ctx, 'click', async () => undefined);
	const asked = f.views[0].hooks.request('POST', 'http://localhost:5173/x');
	f.service.setAgentPaused({projectId: first, paused: true});
	t.false(await asked);
	t.true(signal?.aborted);
});

test('BRW-13 reading the page starts no hold after it', async t => {
	const p = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {
		policy: p.policy,
		now: () => 100,
	});
	await f.service.agentRead(ctx, 'snapshot', async () => undefined);
	t.true(f.views[0].hooks.request('POST', 'http://localhost:5173/x') === true);
});

test('BRW-13 an approved step lets the page send data in the quiet period after it too', async t => {
	const p = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {
		policy: p.policy,
		now: () => 100,
	});
	await f.service.agentUse(ctx, 'submit', async action => {
		action.permit('data');
	});
	t.true(f.views[0].hooks.request('POST', 'http://localhost:5173/x') === true);
	t.deepEqual(p.asked, []);
});

test('BRW-13 an approved step may send data and download without asking again, and only during that action', async t => {
	const p = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {policy: p.policy});
	const cancelled: string[] = [];
	const item = {
		url: 'http://localhost:5173/file.zip',
		filename: 'file.zip',
		totalBytes: 10,
		setDestination: () => cancelled.push('asked where'),
		cancel: () => cancelled.push('cancelled'),
		onProgress: () => {},
		onDone: () => {},
	};
	await f.service.agentUse(ctx, 'click', async action => {
		action.permit('data');
		action.permit('downloads');
		t.true(
			await f.views[0].hooks.request('POST', 'http://localhost:5173/save'),
		);
		f.views[0].hooks.download(item);
	});
	t.deepEqual(cancelled, ['asked where']);
	t.deepEqual(p.asked, []);
	const outcome = await f.service.agentUse(ctx, 'click', async () => {
		f.views[0].hooks.download(item);
	});
	t.deepEqual(outcome.cancelled, ['download']);
	t.deepEqual(cancelled, ['asked where', 'cancelled']);
});

test('BRW-11 a project switch during an agent action is refused, not reported as done', async t => {
	const f = await agentReady(t);
	t.regex(
		await refusal(
			f.service.agentUse(ctx, 'switch', async () => {
				f.service.activate(second);
			}),
		),
		/changed/,
	);
});

test('BRW-14 pausing refuses every agent call until the user resumes, and stops the running action', async t => {
	const f = await agentReady(t);
	let entered!: () => void;
	const inside = new Promise<void>(resolve => {
		entered = resolve;
	});
	const running = f.service.agentUse(ctx, 'click', async ({signal}) => {
		entered();
		await new Promise(resolve => signal.addEventListener('abort', resolve));
	});
	await inside;
	t.true(f.service.get({projectId: first}).agent.busy);
	const paused = f.service.setAgentPaused({projectId: first, paused: true});
	t.true(paused.agent.paused);
	t.regex(await refusal(running), /took control/);
	t.regex(
		await refusal(f.service.agentRead(ctx, 'snapshot', async () => 1)),
		/paused agent control/,
	);
	f.service.setAgentPaused({projectId: first, paused: false});
	await f.service.agentRead(ctx, 'snapshot', async () => 1);
	t.false(f.service.get({projectId: first}).agent.busy);
});

test('BRW-14 interrupting stops the running action and withdraws its question, and the next call still works', async t => {
	const p = scripted([true]);
	const f = await agentReady(t, 'http://localhost:5173/', {policy: p.policy});
	let entered!: () => void;
	const inside = new Promise<void>(resolve => {
		entered = resolve;
	});
	const running = f.service.agentUse(ctx, 'click', async action => {
		entered();
		await new Promise(resolve =>
			action.signal.addEventListener('abort', resolve),
		);
		return action.approve('Submit?');
	});
	await inside;
	f.service.interruptAgent({projectId: first});
	t.regex(await refusal(running), /interrupted/);
	t.deepEqual(p.asked, ['Submit?']);
	await f.service.agentRead(ctx, 'snapshot', async () => 1);
});

test('DEC-50 the saved sites are listed and forgotten only through the active project', async t => {
	let saved = ['https://docs.example.com'];
	const f = fixture(t);
	const sites = new SiteAccess({
		get: () => saved,
		set: list => {
			saved = list;
		},
	});
	const service = new BrowserService({
		project: id => (id === first ? {id, displayName: 'p'} : undefined),
		emit: () => {},
		publicSites: () => false,
		downloadsPath: () => '/tmp',
		profiles: f.profiles,
		clearData: async () => {},
		openExternal: async () => false,
		createView: () => {
			throw new Error('unused');
		},
		sites,
	});
	t.teardown(() => service.close());
	t.throws(() =>
		service.forgetSite({projectId: first, origin: 'https://docs.example.com'}),
	);
	service.activate(first);
	t.deepEqual(service.get({projectId: first}).agent.sites, [
		'https://docs.example.com',
	]);
	t.deepEqual(
		service.forgetSite({projectId: first, origin: 'https://docs.example.com'})
			.agent.sites,
		[],
	);
});

test('BRW-14 a step that refuses after the user stopped it still reports the stop', async t => {
	const f = await agentReady(t);
	let entered!: () => void;
	const inside = new Promise<void>(resolve => {
		entered = resolve;
	});
	const running = f.service.agentUse(ctx, 'click', async ({signal}) => {
		entered();
		await new Promise(resolve => signal.addEventListener('abort', resolve));
		throw new AgentRefusal('The user did not approve it, so nothing was done.');
	});
	await inside;
	f.service.interruptAgent({projectId: first});
	t.is(await refusal(running), 'The user interrupted the action.');
	t.is(
		f.service.get({projectId: first}).agent.activity.at(-1)?.outcome,
		'interrupted',
	);
});
test('BRW-08 changing profile retires every open view', async t => {
	const f = fixture(t);
	const tabs = new BrowserTabs(f.config);
	t.teardown(() => tabs.close());
	tabs.activate(first);
	const projectId = first;
	for (const id of ['browser', 'browser:2']) {
		tabs.tab({projectId, id, action: 'select'});
		await tabs.current.open({projectId, url: 'http://localhost:3000/'});
	}
	tabs.current.setProfile({projectId, profile: 'default'});
	t.true(f.views.every(view => view.destroyed === 1));
	t.is(tabs.tab({projectId, id: 'browser', action: 'select'}).url, null);
});

test('BRW-16 stop during site permission prevents the approved action from starting', async t => {
	const {policy} = scripted();
	const f = await agentReady(t, 'http://localhost:5173/', {policy});
	policy.admit = async () => {
		f.service.interruptAgent({projectId: first});
	};
	let used = false;
	await refusal(
		f.service.agentUse(ctx, 'click', async () => {
			used = true;
		}),
	);
	t.false(used);
	await refusal(f.service.agentOpen(ctx, 'http://localhost:5173/next'));
	t.is(f.views[0].loads.length, 1);
});
