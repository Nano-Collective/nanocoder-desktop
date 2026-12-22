import {copyFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import test from 'ava';
import {
	fakeProject,
	fakeRuntime,
	removeFakeProjects,
} from '@/main/nanocoder/fixtures/fake-project';
import {connectProject, openProject} from '@/main/nanocoder/open-project';
import type {TrustRefusal} from '@/main/nanocoder/trust';

function open(
	root: string,
	answer: boolean,
	env: NodeJS.ProcessEnv = process.env,
	runtime: typeof fakeRuntime & {version?: string} = fakeRuntime,
	onAsk: (refusal: TrustRefusal) => void = () => {},
) {
	const asked: TrustRefusal[] = [];
	const outcome = openProject({
		runtime,
		root,
		clientInfo: {name: 'nanocoder-desktop', version: '0.0.0-test'},
		env,
		mode: 'normal',
		confirmTrust: async refusal => {
			asked.push(refusal);
			onAsk(refusal);
			return answer;
		},
	});
	return {asked, outcome};
}

test.after.always(removeFakeProjects);

for (const source of ['override', 'path'] as const) {
	test(`a published-like 1.31.0 ${source} cannot open a project or request trust (ACP-04 ACP-20)`, async t => {
		const installation = fakeProject();
		const cliPath = path.join(installation, 'cli.mjs');
		copyFileSync(
			path.join(import.meta.dirname, 'fixtures/fake-trust-preflight.mjs'),
			cliPath,
		);
		writeFileSync(path.join(installation, 'preflight-behaviour'), 'published');
		let confirmations = 0;
		const result = connectProject({
			runtime: {nodePath: process.execPath, cliPath, version: '1.31.0', source},
			root: fakeProject(),
			clientInfo: {name: 'fixture', version: '0'},
			confirmTrust: async () => {
				confirmations++;
				return true;
			},
		}).then(async connection => {
			if (!('status' in connection)) await connection.close();
		});
		await t.throwsAsync(result, {
			code: 'UNSUPPORTED',
			message:
				source === 'path'
					? /NANOCODER_DESKTOP_CLI/
					: /could not verify.*directory trust check/i,
		});
		t.is(confirmations, 0);
	});
}

test('a verified 1.31.0 override still asks about the actual selected project and respects cancellation (ACP-20)', async t => {
	const installation = fakeProject();
	const cliPath = path.join(installation, 'cli.mjs');
	copyFileSync(
		path.join(import.meta.dirname, 'fixtures/fake-trust-preflight.mjs'),
		cliPath,
	);
	writeFileSync(path.join(installation, 'preflight-behaviour'), 'refuse');
	const root = fakeProject();
	const asked: TrustRefusal[] = [];
	const result = await connectProject({
		runtime: {
			nodePath: process.execPath,
			cliPath,
			version: '1.31.0',
			source: 'override',
		},
		root,
		clientInfo: {name: 'fixture', version: '0'},
		confirmTrust: async refusal => {
			asked.push(refusal);
			return false;
		},
	});
	t.deepEqual(result, {
		status: 'untrusted',
		message: `Directory ${root} is not trusted.`,
	});
	t.deepEqual(asked, [
		{reason: 'not-trusted', summary: `Directory ${root} is not trusted.`},
	]);
});

test('closes Nanocoder when the session cannot get its mode', async t => {
	const {outcome} = open(fakeProject('no-normal'), true);
	await t.throwsAsync(outcome, {
		message: 'Nanocoder does not offer the normal mode',
	});
});
