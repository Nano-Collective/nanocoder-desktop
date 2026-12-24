import test from 'ava';
import {
	type AgentAction,
	type AgentCancellation,
	type AgentOutcome,
	AgentRefusal,
	type PageDriver,
} from '@/main/browser/browser-service';
import {
	type AgentBrowser,
	browserBrokerTools,
} from '@/main/browser-control/broker';
import type {BrowserTool} from '@/main/browser-control/mcp-server';
import {
	PAGE_SCRIPTS,
	type PageScript,
} from '@/main/browser-control/page-scripts';
import type {TargetFacts} from '@/main/browser-control/sensitive';
import type {BrowserSnapshot} from '@/shared/browser';

const page = (overrides: Partial<BrowserSnapshot> = {}): BrowserSnapshot => ({
	projectId: 'project-a',
	sequence: 1,
	status: 'ready',
	findTarget: null,
	url: 'http://localhost:5173/',
	title: 'Fixture',
	origin: 'http://localhost:5173',
	security: 'local',
	canGoBack: false,
	canGoForward: false,
	blocked: null,
	downloads: [],
	reason: null,
	agent: {paused: false, busy: false, activity: [], sites: []},
	...overrides,
});

const facts = (overrides: Partial<TargetFacts> = {}): TargetFacts => ({
	tag: 'button',
	type: 'button',
	role: 'button',
	name: '',
	id: '',
	autocomplete: '',
	label: 'More',
	submits: false,
	download: false,
	editable: false,
	disabled: false,
	...overrides,
});

const located = (overrides: Record<string, unknown> = {}) => ({
	ref: 'e3',
	facts: facts(),
	visible: true,
	inView: true,
	hitOk: true,
	framed: false,
	x: 40,
	y: 60,
	...overrides,
});

function parseCall(code: string): {script: PageScript; args: unknown} {
	for (const [name, script] of Object.entries(PAGE_SCRIPTS)) {
		const prefix = `(${script})(`;
		if (code.startsWith(prefix))
			return {
				script: name as PageScript,
				args: JSON.parse(code.slice(prefix.length, -1)),
			};
	}
	throw new Error('Not a page script');
}

function harness(
	given: Partial<Record<PageScript, unknown | ((args: never) => unknown)>> & {
		approvals?: boolean[];
	} = {},
	options: {
		refuse?: string;
		signal?: AbortSignal;
		cancelled?: AgentCancellation[];
		page?: BrowserSnapshot;
		approvals?: boolean[];
	} = {},
) {
	const log: string[] = [];
	const questions: string[] = [];
	const permits: string[] = [];
	const {approvals: scripted = options.approvals ?? [], ...answers} = given;
	const approvals = [...scripted];
	const notes: string[] = [];
	const scripts: Array<{script: PageScript; args: unknown}> = [];
	let current = options.page ?? page();
	const driver: PageDriver = {
		run: async code => {
			const call = parseCall(code);
			scripts.push(call);
			const answer = answers[call.script];
			return typeof answer === 'function'
				? (answer as (args: unknown) => unknown)(call.args)
				: answer;
		},
		click: async (x, y) => {
			log.push(`click ${x},${y}`);
		},
		insertText: async text => {
			log.push(`insert ${text}`);
		},
		capture: async () => ({
			data: 'aGk=',
			mimeType: 'image/jpeg',
			width: 640,
			height: 400,
		}),
	};
	const outcome = async <T>(value: T): Promise<AgentOutcome<T>> => ({
		value,
		page: current,
		cancelled: options.cancelled ?? [],
	});
	const guard = () => {
		if (options.refuse) throw new AgentRefusal(options.refuse);
	};
	const action = (): AgentAction => ({
		driver,
		signal: options.signal ?? new AbortController().signal,
		note: text => notes.push(text),
		approve: async title => {
			questions.push(title);
			return approvals.shift() ?? false;
		},
		permit: kind => permits.push(kind),
	});
	const browser: AgentBrowser = {
		agentOpen: async (context, url) => {
			guard();
			log.push(`open ${context.projectId} ${url}`);
			current = page({url});
			return outcome(null);
		},
		agentNavigate: async (context, step) => {
			guard();
			log.push(`${step} ${context.projectId}`);
			return outcome(null);
		},
		agentUse: async (context, _label, use) => {
			guard();
			log.push(`use ${context.projectId}`);
			return outcome(await use(action()));
		},
		agentRead: async (context, _label, read) => {
			guard();
			log.push(`read ${context.projectId}`);
			return outcome(await read(action()));
		},
		pageFor: () => current,
	};
	const tools = new Map(
		browserBrokerTools(browser, {delay: async () => {}}).map(tool => [
			tool.name,
			tool,
		]),
	);
	const call = async (name: string, args: Record<string, unknown> = {}) => {
		const tool = tools.get(name) as BrowserTool;
		const parsed = (tool.input ?? {parse: (value: unknown) => value}).parse(
			args,
		);
		return tool.call(
			{projectId: 'project-a', sessionId: 's1'},
			parsed as never,
		);
	};
	return {
		tools,
		call,
		log,
		scripts,
		questions,
		permits,
		notes,
		setPage: (next: BrowserSnapshot) => {
			current = next;
		},
	};
}

test('offers the typed operations only, with read-only hints for looking (BRW-11 DEC-50)', t => {
	const {tools} = harness();
	t.deepEqual(
		[...tools.values()].map(tool => [tool.name, tool.readOnly]),
		[
			['desktop_browser_open', false],
			['desktop_browser_back', false],
			['desktop_browser_reload', false],
			['desktop_browser_wait', true],
			['desktop_browser_snapshot', true],
			['desktop_browser_screenshot', true],
			['desktop_browser_click', false],
			['desktop_browser_type', false],
			['desktop_browser_scroll', false],
		],
	);
	for (const tool of tools.values())
		t.false(/eval|script|javascript/i.test(tool.name));
});

test('argument schemas bound every value and need exactly one target (SEC-13)', t => {
	const {tools} = harness();
	const parse = (name: string, args: unknown) =>
		tools.get(name)?.input?.safeParse(args).success;
	t.true(parse('desktop_browser_open', {url: 'http://localhost:1/'}));
	t.false(parse('desktop_browser_open', {url: 'x'.repeat(2049)}));
	t.false(parse('desktop_browser_click', {}));
	t.false(parse('desktop_browser_click', {ref: 'e1', selector: 'a'}));
	t.false(parse('desktop_browser_click', {ref: 'node1'}));
	t.false(parse('desktop_browser_click', {selector: 'a'.repeat(501)}));
	t.true(parse('desktop_browser_click', {selector: '#go'}));
	t.false(parse('desktop_browser_type', {ref: 'e1', text: 'x'.repeat(2001)}));
	t.false(parse('desktop_browser_type', {ref: 'e1', text: ''}));
	t.false(parse('desktop_browser_wait', {for: 'load', timeoutMs: 30_001}));
	t.false(parse('desktop_browser_wait', {for: 'text'}));
	t.true(parse('desktop_browser_wait', {for: 'text', value: 'Ready'}));
	t.false(parse('desktop_browser_snapshot', {maxChars: 20_001}));
	t.false(parse('desktop_browser_scroll', {}));
	t.false(parse('desktop_browser_scroll', {direction: 'down', ref: 'e1'}));
	t.true(parse('desktop_browser_scroll', {direction: 'down', amount: 400}));
	t.false(parse('desktop_browser_scroll', {direction: 'down', amount: 10_001}));
	t.false(parse('desktop_browser_snapshot', {script: 'alert(1)'}));
});

test('a refusal from the browser reaches the agent as an error result naming the rule', async t => {
	const {call} = harness({}, {refuse: 'The in-app browser is not on screen.'});
	t.deepEqual(await call('desktop_browser_snapshot'), {
		text: 'The in-app browser is not on screen.',
		isError: true,
	});
});

test('BRW-14 interruption during lookup or focus prevents later browser input', async t => {
	for (const step of ['click', 'type', 'scroll']) {
		const abort = new AbortController();
		const {call, log, scripts} = harness(
			{
				locate: () => {
					if (step !== 'type') abort.abort();
					return located({facts: facts({editable: true})});
				},
				prepareType: () => {
					abort.abort();
					return {focused: true, keep: null};
				},
			},
			{signal: abort.signal},
		);
		const result = await call(
			'desktop_browser_' + step,
			step === 'type' ? {ref: 'e3', text: 'draft'} : {ref: 'e3'},
		);
		t.deepEqual(log, ['use project-a']);
		t.false(scripts.some(entry => entry.script === 'scroll'));
		t.true(result.isError);
	}
});

test('click refuses stale, missing, hidden, covered and disabled targets without clicking', async t => {
	const cases: Array<[unknown, RegExp]> = [
		[{error: 'stale'}, /no longer on the page. Take a new snapshot/],
		[{error: 'missing'}, /No element matches that selector/],
		[{error: 'selector'}, /not a valid CSS selector/],
		[located({visible: false}), /not visible/],
		[located({inView: false}), /not visible/],
		[located({hitOk: false}), /Another element covers it/],
		[located({framed: true}), /embedded frame/],
		[located({facts: facts({disabled: true})}), /disabled/],
	];
	for (const [answer, message] of cases) {
		const {call, log} = harness({locate: answer});
		const result = await call('desktop_browser_click', {selector: '#x'});
		t.true(result.isError, String(message));
		t.regex(result.text, message);
		t.deepEqual(log, ['use project-a']);
	}
});

test('BRW-13 a sensitive click asks the user first, and a refusal clicks nothing', async t => {
	const {call, log, questions} = harness({
		locate: located({facts: facts({submits: true, label: 'Delete account'})}),
		approvals: [false],
	});
	const result = await call('desktop_browser_click', {ref: 'e3'});
	t.true(result.isError);
	t.is(
		result.text,
		'The user did not approve it, so nothing was done (it would submit a form, and its wording suggests a purchase, payment, deletion or confirmation).',
	);
	t.deepEqual(questions, [
		'The agent wants to click [e3] button "Delete account" on http://localhost:5173: it would submit a form, and its wording suggests a purchase, payment, deletion or confirmation. Allow it?',
	]);
	t.false(log.some(line => line.startsWith('click')));
});

test('BRW-13 an approved click checks the target again, may send data, and then clicks', async t => {
	const target = located({facts: facts({submits: true, label: 'Save'})});
	const {call, log, scripts, permits} = harness({
		locate: target,
		approvals: [true],
	});
	const result = await call('desktop_browser_click', {selector: 'form button'});
	t.falsy(result.isError);
	t.deepEqual(
		scripts.map(entry => entry.args),
		[
			{target: {selector: 'form button'}, scroll: true},
			{target: {ref: 'e3'}, scroll: true},
		],
	);
	t.deepEqual(permits, ['data']);
	t.true(log.includes('click 40,60'));
});

test('BRW-13 an approved download click may download, and a file chooser is never clicked', async t => {
	const download = harness({
		locate: located({facts: facts({tag: 'a', download: true, label: 'Get'})}),
		approvals: [true],
	});
	await download.call('desktop_browser_click', {ref: 'e3'});
	t.deepEqual(download.permits, ['downloads']);
	const chooser = harness({
		locate: located({facts: facts({tag: 'input', type: 'file'})}),
		approvals: [true],
	});
	const refused = await chooser.call('desktop_browser_click', {ref: 'e3'});
	t.regex(refused.text, /Choosing files to upload is not available/);
	t.deepEqual(chooser.questions, []);
});

test('BRW-13 a target that changed while the user decided is not clicked', async t => {
	let calls = 0;
	const {call, log} = harness({
		locate: () =>
			++calls === 1
				? located({facts: facts({submits: true, label: 'Save'})})
				: located({facts: facts({submits: true, label: 'Delete everything'})}),
		approvals: [true],
	});
	const result = await call('desktop_browser_click', {ref: 'e3'});
	t.regex(result.text, /changed while the user decided/);
	t.false(log.some(line => line.startsWith('click')));
});

test('BRW-13 typing into password, payment and one-time-code fields asks first; file fields and things that take no text are refused', async t => {
	const cases: Array<[Partial<TargetFacts>, RegExp]> = [
		[{type: 'password', editable: true}, /password field/],
		[{autocomplete: 'cc-number', editable: true}, /payment field/],
		[{autocomplete: 'one-time-code', editable: true}, /one-time code/],
	];
	for (const [overrides, message] of cases) {
		const {call, log, questions} = harness({
			locate: located({
				facts: facts({tag: 'input', type: 'text', ...overrides}),
			}),
			prepareType: {focused: true, keep: null},
			approvals: [false],
		});
		const result = await call('desktop_browser_type', {
			ref: 'e3',
			text: '👩‍💻',
		});
		t.true(result.isError, String(message));
		t.regex(questions[0] ?? '', message);
		t.regex(questions[0] ?? '', /type 1 character into/);
		t.false(log.some(line => line.startsWith('insert')));
	}
	for (const [overrides, message] of [
		[{type: 'file'}, /Choosing files to upload/],
		[{tag: 'div', type: '', editable: false}, /does not take text/],
	] as Array<[Partial<TargetFacts>, RegExp]>) {
		const {call, questions} = harness({
			locate: located({
				facts: facts({tag: 'input', type: 'text', ...overrides}),
			}),
			approvals: [true],
		});
		const result = await call('desktop_browser_type', {ref: 'e3', text: 'x'});
		t.regex(result.text, message);
		t.deepEqual(questions, []);
	}
	const approved = harness({
		locate: located({
			facts: facts({
				tag: 'input',
				type: 'password',
				editable: true,
				label: 'Password',
			}),
		}),
		prepareType: {focused: true, keep: null},
		approvals: [true],
	});
	await approved.call('desktop_browser_type', {ref: 'e3', text: 'hunter2'});
	t.true(approved.log.includes('insert hunter2'));
	t.false(approved.questions[0]?.includes('hunter2'));
});

test('cancelled requests and downloads are reported after an action (BRW-13)', async t => {
	const {call} = harness(
		{locate: located()},
		{cancelled: ['request', 'download']},
	);
	const result = await call('desktop_browser_click', {ref: 'e3'});
	t.regex(result.text, /tried to send data.*cancelled/);
	t.regex(result.text, /started a download.*cancelled/);
});
