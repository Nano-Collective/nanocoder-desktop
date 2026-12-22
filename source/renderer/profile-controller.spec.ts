import test from 'ava';
import {ProfileController} from '@/renderer/profile-controller';
import type {IpcResult} from '@/shared/ipc';
import type {LocalProfile, ProfileApi, ProfilePatch} from '@/shared/profile';

const base: LocalProfile = {
	name: null,
	role: null,
	avatar: {kind: 'generated', url: 'data:image/svg+xml;base64,AA=='},
};
const ok = <T>(value: T): IpcResult<T> => ({ok: true, value});
const refused = (message: string): IpcResult<never> => ({
	ok: false,
	error: {code: 'LIMIT', message, retryable: false},
});

// Each call waits until the test answers it, so overlapping calls can be ordered.
function bridge() {
	const calls: Array<{
		method: keyof ProfileApi;
		patch?: ProfilePatch;
		answer: (result: IpcResult<LocalProfile | null>) => void;
		fail: () => void;
	}> = [];
	const call = (method: keyof ProfileApi) => (patch?: ProfilePatch) =>
		new Promise<IpcResult<LocalProfile | null>>((resolve, reject) => {
			calls.push({
				method,
				...(patch && {patch}),
				answer: resolve,
				fail: () => reject(new Error('bridge gone')),
			});
		});
	const api = {
		get: call('get'),
		previewAvatar: async () => ok(null),
		discardAvatarPreview: async () => ok(undefined),
		update: call('update'),
		randomiseAvatar: call('randomiseAvatar'),
		chooseAvatarImage: call('chooseAvatarImage'),
	} as ProfileApi;
	return {api, calls};
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('DEC-59 the controller loads the profile once and tells subscribers', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	let notified = 0;
	controller.subscribe(() => notified++);
	t.is(controller.snapshot().profile, null);
	const load = controller.load();
	b.calls[0].answer(ok(base));
	await load;
	t.deepEqual(controller.snapshot().profile, base);
	t.true(notified > 0);
});

test('DEC-59 a name is checked, trimmed and saved, and the draft clears once saved', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	controller.setDraftName('   ');
	t.false(await controller.saveName());
	t.is(controller.snapshot().nameProblem, 'enter a name.');
	t.is(b.calls.length, 0);
	controller.setDraftName(`  ${'x'.repeat(65)} `);
	t.false(await controller.saveName());
	t.is(controller.snapshot().nameProblem, 'use 64 characters or fewer.');
	controller.setDraftName('Ada\u0007');
	t.false(await controller.saveName());
	t.is(
		controller.snapshot().nameProblem,
		'remove line breaks and control characters.',
	);
	controller.setDraftName('  Ada  ');
	t.is(controller.snapshot().nameProblem, null);
	const saving = controller.saveName();
	t.deepEqual(b.calls[0].patch, {name: 'Ada'});
	b.calls[0].answer(ok({...base, name: 'Ada'}));
	t.true(await saving);
	t.is(controller.snapshot().profile?.name, 'Ada');
	t.is(controller.snapshot().draftName, null);
});

test('DEC-59 an unchanged name is not sent again, and text typed during a save is kept', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok({...base, name: 'Ada'}));
	await load;
	controller.setDraftName(' Ada ');
	t.true(await controller.saveName());
	t.is(b.calls.length, 1);
	t.is(controller.snapshot().draftName, null);

	controller.setDraftName('Grace');
	const saving = controller.saveName();
	controller.setDraftName('Grace Hopper');
	b.calls[1].answer(ok({...base, name: 'Grace'}));
	await saving;
	t.is(controller.snapshot().draftName, 'Grace Hopper');
});

test('DEC-59 changing a name back while its save is pending still saves the change', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok({...base, name: 'Ada'}));
	await load;
	controller.setDraftName('Grace');
	const first = controller.saveName();
	controller.setDraftName('Ada');
	const second = controller.saveName();
	t.is(b.calls.length, 3);
	t.deepEqual(b.calls[2].patch, {name: 'Ada'});
	b.calls[2].answer(ok({...base, name: 'Ada'}));
	t.true(await second);
	b.calls[1].answer(ok({...base, name: 'Grace'}));
	t.true(await first);
	t.is(controller.snapshot().profile?.name, 'Ada');
	t.is(controller.snapshot().draftName, null);
	t.is(b.calls[3].method, 'get');
	b.calls[3].answer(ok({...base, name: 'Ada'}));
	await settle();

	controller.setDraftName('Ada');
	t.true(await controller.saveName());
	t.is(b.calls.length, 4);
});

test('DEC-59 a refused save keeps the draft and shows the reason', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	controller.setDraftName('Ada');
	const saving = controller.saveName();
	b.calls[0].answer(refused('the profile could not be saved. try again.'));
	t.false(await saving);
	t.is(controller.snapshot().draftName, 'Ada');
	t.is(
		controller.snapshot().error,
		'the profile could not be saved. try again.',
	);
	const role = controller.setRole('designer');
	b.calls[1].fail();
	t.false(await role);
	t.is(controller.snapshot().error, 'your profile could not be saved.');
});

test('DEC-59 an older answer never replaces a newer one', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	const role = controller.setRole('engineer');
	b.calls[1].answer(ok({...base, role: 'engineer'}));
	await role;
	b.calls[0].answer(ok(base));
	await load;
	t.is(controller.snapshot().profile?.role, 'engineer');

	const first = controller.setRole('designer');
	const second = controller.setRole('other');
	b.calls[3].answer(ok({...base, role: 'other'}));
	await second;
	b.calls[2].answer(ok({...base, role: 'designer'}));
	await first;
	t.is(controller.snapshot().profile?.role, 'other');
	t.is(b.calls[4].method, 'get');
	b.calls[4].answer(ok({...base, role: 'other'}));
	await settle();
	t.is(controller.snapshot().profile?.role, 'other');
});

test('DEC-59 a change answered after a newer one reloads the profile so it is not lost', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok(base));
	await load;
	const upload = controller.chooseImage();
	const role = controller.setRole('designer');
	b.calls[2].answer(ok({...base, role: 'designer'}));
	t.true(await role);
	const uploaded = {
		...base,
		role: 'designer',
		avatar: {kind: 'image', url: 'data:image/png;base64,AA=='},
	} as const;
	b.calls[1].answer(ok(uploaded));
	t.true(await upload);
	t.is(b.calls.length, 4);
	t.is(b.calls[3].method, 'get');
	b.calls[3].answer(ok(uploaded));
	await settle();
	t.deepEqual(controller.snapshot().profile, uploaded);
});

test('DEC-59 saving the same name again while it is pending sends it once and keeps it until saved', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok({...base, name: 'Ada'}));
	await load;
	controller.setDraftName('Grace');
	const enter = controller.saveName();
	const blur = controller.saveName();
	t.is(b.calls.length, 2);
	t.is(controller.snapshot().draftName, 'Grace');
	b.calls[1].answer(refused('the profile could not be saved. try again.'));
	t.false(await enter);
	t.false(await blur);
	t.is(controller.snapshot().draftName, 'Grace');

	const again = controller.saveName();
	const leave = controller.saveName();
	t.is(b.calls.length, 3);
	t.deepEqual(b.calls[2].patch, {name: 'Grace'});
	b.calls[2].answer(ok({...base, name: 'Grace'}));
	t.true(await again);
	t.true(await leave);
	t.is(controller.snapshot().draftName, null);
	t.is(controller.snapshot().profile?.name, 'Grace');
});

test('DEC-59 an older name save never clears a newer draft', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok({...base, name: 'Ada'}));
	await load;
	controller.setDraftName('Alice');
	const alice = controller.saveName();
	controller.setDraftName('Bob');
	const bob = controller.saveName();
	controller.setDraftName('Alice');
	b.calls[1].answer(ok({...base, name: 'Alice'}));
	t.true(await alice);
	t.is(controller.snapshot().draftName, 'Alice');
	b.calls[2].answer(ok({...base, name: 'Bob'}));
	t.true(await bob);
	t.is(controller.snapshot().profile?.name, 'Bob');
	t.is(controller.snapshot().draftName, 'Alice');
});

test('DEC-59 a refused change is shown until the same field changes again, whatever else saves meanwhile', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok(base));
	await load;
	const upload = controller.chooseImage();
	const role = controller.setRole('designer');
	b.calls[2].answer(ok({...base, role: 'designer'}));
	t.true(await role);
	b.calls[1].answer(refused('choose an image of 5 MB or less.'));
	t.false(await upload);
	t.is(controller.snapshot().error, 'choose an image of 5 MB or less.');

	const name = controller.setRole('other');
	controller.setDraftName('Ada');
	const saved = controller.saveName();
	b.calls[4].answer(ok({...base, name: 'Ada'}));
	t.true(await saved);
	t.is(controller.snapshot().error, 'choose an image of 5 MB or less.');
	b.calls[3].answer(refused('the profile could not be saved. try again.'));
	t.false(await name);
	t.is(
		controller.snapshot().error,
		'the profile could not be saved. try again.',
	);

	const older = controller.setRole('engineer');
	const newer = controller.setRole('researcher');
	b.calls[6].answer(ok({...base, role: 'researcher'}));
	t.true(await newer);
	b.calls[5].answer(refused('an older role change failed.'));
	t.false(await older);
	t.is(controller.snapshot().error, 'choose an image of 5 MB or less.');

	const randomise = controller.randomise();
	b.calls[7].answer(ok(base));
	t.true(await randomise);
	t.is(controller.snapshot().error, null);
	await settle();
});

test('DEC-59 going back to the saved name clears its refusal, and an earlier error shows again', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok({...base, name: 'Ada'}));
	await load;
	const upload = controller.chooseImage();
	b.calls[1].answer(refused('choose an image of 5 MB or less.'));
	t.false(await upload);
	controller.setDraftName('Grace');
	const saving = controller.saveName();
	b.calls[2].answer(refused('the profile could not be saved. try again.'));
	t.false(await saving);
	t.is(
		controller.snapshot().error,
		'the profile could not be saved. try again.',
	);

	controller.setDraftName('Ada');
	t.true(await controller.saveName());
	t.is(b.calls.length, 3);
	t.is(controller.snapshot().draftName, null);
	t.is(controller.snapshot().error, 'choose an image of 5 MB or less.');
});

test('DEC-59 one image picker at a time, and a cancelled pick keeps the avatar', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const load = controller.load();
	b.calls[0].answer(ok(base));
	await load;
	const choosing = controller.chooseImage();
	t.true(controller.snapshot().choosing);
	t.false(await controller.chooseImage());
	t.is(b.calls.length, 2);
	b.calls[1].answer(ok(null));
	t.true(await choosing);
	t.false(controller.snapshot().choosing);
	t.deepEqual(controller.snapshot().profile, base);

	const uploaded = {
		...base,
		avatar: {kind: 'image', url: 'data:image/png;base64,AA=='},
	} as const;
	const again = controller.chooseImage();
	b.calls[2].answer(ok(uploaded));
	await again;
	t.deepEqual(controller.snapshot().profile, uploaded);

	const refusedPick = controller.chooseImage();
	b.calls[3].answer(refused('choose an image of 5 MB or less.'));
	t.false(await refusedPick);
	t.is(controller.snapshot().error, 'choose an image of 5 MB or less.');
	t.deepEqual(controller.snapshot().profile, uploaded);

	const randomise = controller.randomise();
	b.calls[4].answer(ok(base));
	t.true(await randomise);
	t.is(controller.snapshot().error, null);
	t.deepEqual(controller.snapshot().profile, base);
	await settle();
});

test('DEC-59 a settings save publishes the committed profile once and keeps it on a refused change', async t => {
	const b = bridge();
	const controller = new ProfileController(b.api);
	const loading = controller.load();
	const patch = {
		name: 'Ada',
		role: 'designer',
		avatarPreviewId: '790713a9-f6b3-41ec-95f0-04e5723fa0ca',
	} as const;
	const saved = {...base, name: 'Ada', role: 'designer'} as const;
	const save = controller.saveSettings(patch);
	t.deepEqual(b.calls[1].patch, patch);
	b.calls[1].answer(ok(saved));
	t.is(await save, null);
	b.calls[0].answer(ok(base));
	await loading;
	t.deepEqual(controller.snapshot().profile, saved);
	const another = controller.saveSettings({role: null});
	b.calls[2].answer(refused('Please try again.'));
	t.is(await another, 'Please try again.');
	t.deepEqual(controller.snapshot().profile, saved);
	t.is(b.calls.length, 3);
});
