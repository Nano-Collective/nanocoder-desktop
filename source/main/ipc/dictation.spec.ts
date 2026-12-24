import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'ava';
import {Dictation, recordEnglish, SpeechFrames} from '@/main/ipc/dictation';

test('cancelling during startup or transcription discards late results', async t => {
	const session = new Dictation();
	const id = crypto.randomUUID();
	const pending = session.start(id, async () => async () => 'late');
	session.cancel(id);
	await t.throwsAsync(() => pending);
	await session.start(id, async () => async () => 'late');
	const result = session.finish(id);
	session.cancel(id);
	await t.throwsAsync(() => result);
});

test('native dictation frames handle splits, repeated hypotheses and final results', t => {
	const received: string[] = [];
	const decoder = new SpeechFrames(text => received.push(text));
	decoder.push('part');
	decoder.push('ial:"New"\npartial:"New York"\nfinal:"New York."\n');
	t.deepEqual(received, ['New', 'New York']);
	t.is(decoder.finalText(), 'New York.');
	t.throws(() => decoder.push('partial:"junk"\n'));
	t.throws(() => new SpeechFrames(() => {}).push('partial:{}\n'));
	t.throws(() => new SpeechFrames(() => {}).push('a'.repeat(100000)));
});

if (process.platform !== 'win32') {
	test('a helper exit after ready ends recording without waiting for Finish', async t => {
		const dir = await mkdtemp(join(tmpdir(), 'dictation-'));
		t.teardown(() => rm(dir, {recursive: true, force: true}));
		const binary = join(dir, 'speech');
		await writeFile(binary, "#!/bin/sh\nprintf 'ready\\n'\nexit 1\n", {
			mode: 0o700,
		});
		let notify!: (message: string) => void;
		const stopped = new Promise<string>(resolve => {
			notify = resolve;
		});
		const finish = await recordEnglish(
			binary,
			new AbortController().signal,
			() => {},
			notify,
		);
		t.regex(await stopped, /Could not record/);
		await t.throwsAsync(finish);
	});
}
