import {readFileSync} from 'node:fs';
import path from 'node:path';
import test from 'ava';
import {describeAgent} from '@/main/nanocoder/capabilities';
import {
	gatesFor,
	readRecord,
	recordedVersions,
} from '@/main/nanocoder/conformance/records';
import {LAST_TESTED_VERSION} from '@/main/nanocoder/version-policy';

const bundled = JSON.parse(
	readFileSync(path.resolve('scripts', 'nanocoder-bundle.json'), 'utf8'),
).version as string;

test('the bundled version and the last tested version each have a recorded initialize answer (ACP-04 ACP-21)', t => {
	const recorded = recordedVersions();
	t.true(recorded.includes(bundled), `no record for the bundled ${bundled}`);
	t.true(
		recorded.includes(LAST_TESTED_VERSION),
		`no record for the tested ${LAST_TESTED_VERSION}`,
	);
});

test('a recorded answer that lacks a capability leaves the gate closed with its reason (ACP-03)', t => {
	const record = readRecord(bundled);
	if (!record) return t.fail('no bundled record');
	const stripped = {
		...record.initialize,
		agentCapabilities: {loadSession: true},
	};
	const gates = gatesFor(stripped);
	t.false(gates.features.resume);
	t.false(gates.features.browserControl);
	t.false(describeAgent('/r', stripped).capabilities.perSessionModel);
});
