import test from 'ava';
import {capabilityGates, describeAgent} from '@/main/nanocoder/capabilities';

test('reads HTTP client MCP servers as offered only when it is exactly true (DEC-47)', t => {
	const offered = (mcpCapabilities: unknown) =>
		describeAgent('/p', {
			protocolVersion: 1,
			agentCapabilities: {mcpCapabilities},
		} as unknown as Parameters<typeof describeAgent>[1]).capabilities.mcp;
	t.deepEqual(offered({http: true}), {http: true, sse: false});
	t.deepEqual(offered({http: true, sse: true}), {http: true, sse: true});
	t.deepEqual(offered({http: 'yes', sse: 1}), {http: false, sse: false});
	t.deepEqual(offered(undefined), {http: false, sse: false});
});

test('refused versions turn every feature off even when advertised or probed', t => {
	const agent = describeAgent('/p', {
		protocolVersion: 1,
		agentInfo: {name: 'nanocoder', version: '1.30.0'},
		agentCapabilities: {
			sessionCapabilities: {resume: {}, close: {}, delete: {}, list: {}},
		},
	});
	const gates = capabilityGates('project', agent, {
		rename: true,
		timeline: true,
		pin: true,
		read: true,
	});
	t.true(
		Object.values(gates.features).every(
			gate => !gate.enabled && gate.reason === gates.versionPolicy.reason,
		),
	);
});

test('agent browser control is on only with HTTP MCP servers, Nanocoder 1.32.0 or later and the desktop server attached (ACP-22 BRW-17)', t => {
	const agent = (version: string, http: boolean) =>
		describeAgent('/p', {
			protocolVersion: 1,
			agentInfo: {name: 'nanocoder', version},
			agentCapabilities: {mcpCapabilities: {http}},
		});
	const probes = {rename: false, timeline: false, pin: false, read: false};
	const gate = (version: string, http: boolean, attached: boolean) =>
		capabilityGates('project', agent(version, http), probes, attached).features
			.browserControl;
	t.deepEqual(gate('1.32.0', true, true), {enabled: true, reason: null});
	t.deepEqual(gate('1.32.0', false, true), {
		enabled: false,
		reason:
			'Nanocoder did not report mcpCapabilities.http, which the desktop browser server needs.',
	});
	t.deepEqual(gate('1.31.0', true, true), {
		enabled: false,
		reason:
			'Nanocoder 1.31.0 predates client mcpServers support, which arrived in 1.32.0.',
	});
	t.deepEqual(gate('1.32.0', true, false), {
		enabled: false,
		reason: 'The desktop browser server is not running for this project.',
	});
	t.false(gate('1.30.0', true, true).enabled);
	t.false(
		capabilityGates('project', agent('1.32.0', true), probes).features
			.browserControl.enabled,
	);
});

test("BRW-18 the switch for Nanocoder's own browser is gated on 1.32.0, with the reason (DEC-48)", t => {
	const gate = (version: string) =>
		capabilityGates(
			'project',
			describeAgent('/p', {
				protocolVersion: 1,
				agentInfo: {name: 'nanocoder', version},
			}),
			{rename: false, timeline: false, pin: false, read: false},
		).features.nanocoderBrowserOff;
	t.deepEqual(gate('1.32.0'), {enabled: true, reason: null});
	t.deepEqual(gate('1.31.0'), {
		enabled: false,
		reason:
			"Nanocoder 1.31.0 cannot turn its own browser tool off for a session; that needs 1.32.0. Its browser stays on and does not follow the desktop's browser settings.",
	});
});

test('REL-02 the exact bundled version carries no untested warning, and any other version still does', t => {
	const agent = (version: string) =>
		describeAgent('/p', {
			protocolVersion: 1,
			agentInfo: {name: 'nanocoder', version},
		});
	const probes = {rename: false, timeline: false, pin: false, read: false};
	t.deepEqual(
		capabilityGates('p', agent('1.32.0'), probes, false, '1.32.0')
			.versionPolicy,
		{status: 'bundled', version: '1.32.0', reason: null},
	);
	t.is(
		capabilityGates('p', agent('1.33.0'), probes, false, '1.32.0').versionPolicy
			.status,
		'untested',
	);
	t.is(
		capabilityGates('p', agent('1.33.0'), probes).versionPolicy.status,
		'untested',
	);
	t.is(
		capabilityGates('p', agent('1.32.0'), probes).versionPolicy.status,
		'supported',
	);
});
