import test from 'ava';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Composer, type ComposerProps} from '@/renderer/composer';

const props: ComposerProps = {
	draft: 'retained fixture draft',
	editable: true,
	sendReason: null,
	controlReason: null,
	projectName: 'fixture',
	projectControls: null,
	mode: 'normal',
	defaultMode: 'normal',
	modePending: true,
	running: false,
	stopping: false,
	commands: [],
	onDraft() {},
	onSend() {},
	onCancel() {},
	onMode() {},
	onDefault() {},
	onConfig() {},
};
const render = (patch: Partial<ComposerProps> = {}) =>
	renderToStaticMarkup(createElement(Composer, {...props, ...patch}));

test('CHAT-10 uses the configured provider mark, never the model family', t => {
	const withProvider = (name: string) =>
		render({
			projectControls: {
				projectId: 'project',
				threadId: 'thread',
				revision: '1',
				modelScope: 'thread',
				modelGate: {enabled: true, reason: null},
				configOptions: [
					{
						id: 'provider',
						name: 'Provider',
						currentValue: 'source',
						options: [{name, value: 'source'}],
					},
					{
						id: 'model',
						name: 'Model',
						currentValue: 'gpt',
						options: [{name: 'GPT-5.4', value: 'gpt'}],
					},
				],
			},
		});
	t.regex(withProvider('OpenAI'), /openai\.svg.*GPT-5\.4/);
	t.regex(withProvider('OpenCode'), /provider-opencode.*GPT-5\.4/);
	t.regex(withProvider('OpenCode Zen'), /provider-opencode.*GPT-5\.4/);
	t.regex(withProvider('LM Studio'), /lmstudio\.svg.*GPT-5\.4/);
	t.regex(withProvider('Google'), /gemini-color\.svg.*GPT-5\.4/);
	t.regex(withProvider('Local proxy'), /provider-custom.*GPT-5\.4/);
	t.notRegex(withProvider('Local proxy'), /openai\.svg/);
});

test('CHAT-06 a pending Side chat draft offers no queue shortcut or second stop', t => {
	const html = render({
		sideChat: true,
		running: true,
		waitingForDecision: true,
	});
	t.false(html.includes('enter queues'));
	t.false(html.includes('Stop side chat'));
	t.true(html.includes('Draft a follow-up'));
});

test('the attach-from-files control exposes the trusted-project requirement', t => {
	const reason = 'open a trusted project first';
	const html = render({onOpenFiles() {}, filesDisabledReason: reason});
	const button = html.match(
		/<button[^>]*aria-label="Add attachment"[^>]*>/,
	)?.[0];
	t.truthy(button?.includes('disabled=""'));
	t.truthy(button?.includes(`aria-description="${reason}"`));
});

test('mode selection distinguishes pending yolo from a project default and discloses alwaysAllow (CHAT-11 DEC-31)', t => {
	const html = render({mode: 'yolo'});
	t.true(html.includes('yolo · pending first message'));
	t.true(
		html.includes(
			'tools in Nanocoder&#x27;s alwaysAllow list still run without asking.',
		),
	);
	t.regex(
		html,
		/<button(?=[^>]*disabled="")[^>]*>use as this project&#x27;s default<\/button>/,
	);
	t.true(html.includes('yolo cannot be a project default'));
	const nonDefault = render({mode: 'plan', modePending: false});
	t.true(nonDefault.includes('use as this project&#x27;s default'));
	t.true(nonDefault.includes('project default: normal'));
});

test('composer shows reported context as one labelled percentage with exact token counts (CHAT-19 U.5)', t => {
	const absent = render();
	t.false(absent.includes('role="progressbar"'));
	t.false(absent.includes('composer-context'));
	t.false(absent.includes('estimated'));
	const actual = render({context: {used: 32, size: 100}});
	t.is(actual.match(/role="progressbar"/g)?.length, 1);
	t.regex(actual, /<span[^>]*role="progressbar"[^>]*>Context 32%<\/span>/);
	t.true(actual.includes('aria-valuenow="32"'));
	t.true(actual.includes('aria-valuetext="32 of 100 reported context tokens"'));
	t.true(actual.includes('title="32 of 100 reported context tokens"'));
	t.regex(actual, /<\/form>.*composer-thread-meta.*fixture.*composer-context/);
	const side = render({sideChat: true, context: {used: 32, size: 100}});
	t.regex(side, /<\/form>.*composer-thread-meta.*Context 32%/);
});

test('one stashed draft is named in the singular (#73)', t => {
	const html = render({stashes: [{id: 's1', preview: 'only'}]});
	t.true(html.includes('<span class="dropdown-value">1 stashed draft</span>'));
});
