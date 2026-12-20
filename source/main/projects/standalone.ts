import {randomUUID} from 'node:crypto';
import {constants, mkdirSync} from 'node:fs';
import {lstat, mkdir, open, readdir} from 'node:fs/promises';
import path from 'node:path';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {TrustRefusal} from '@/main/nanocoder/trust';
import {canonicalPath, canonicalPathSync, isInside} from '@/main/paths';
import type {DesktopStore} from '@/main/store/contracts';
import type {ProjectInfo} from '@/shared/ipc';

const FOLDER = 'standalone';

const unsafe = () =>
	new IpcFailure('DENIED', 'The standalone workspace folder is not usable');

export const reservedFolder = () =>
	new IpcFailure(
		'DENIED',
		'This folder is kept for standalone threads; choose another folder',
	);

const expectedFolder = (userData: string) => {
	try {
		return path.join(canonicalPathSync(userData), FOLDER);
	} catch {
		return undefined;
	}
};

// Standalone threads run in an empty folder the app owns inside its data folder (DEC-62).
export async function prepareStandaloneFolder(
	userData: string,
): Promise<string> {
	try {
		const folder = path.join(await canonicalPath(userData), FOLDER);
		await mkdir(folder, {mode: 0o700}).catch((error: unknown) => {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
		});
		if (process.platform === 'win32') {
			const info = await lstat(folder);
			if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe();
		} else {
			// Opened without following links, so the checks and the chmod hit the same folder.
			const handle = await open(
				folder,
				constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
			);
			try {
				const info = await handle.stat();
				if (!info.isDirectory() || info.uid !== process.getuid?.())
					throw unsafe();
				if ((info.mode & 0o077) !== 0) await handle.chmod(0o700);
			} finally {
				await handle.close();
			}
		}
		if ((await canonicalPath(folder)) !== folder) throw unsafe();
		return folder;
	} catch (error) {
		throw error instanceof IpcFailure ? error : unsafe();
	}
}

export const workspaceProjects = (projects: readonly ProjectInfo[]) =>
	projects.filter(project => project.scope === 'project');

export const folderProject = (project: ProjectInfo | undefined) =>
	project?.scope === 'project' ? project : undefined;

export const insideStandalone = (
	root: string,
	projects: readonly ProjectInfo[],
) =>
	projects.some(
		project =>
			project.scope === 'standalone' && isInside(root, [project.canonicalRoot]),
	);

// The runtime lookup refuses every root it cannot resolve (#212), so a deleted
// standalone folder is recreated first, and only at the expected path.
export function runtimeLookupRoots(
	projects: readonly ProjectInfo[],
	userData: string,
): string[] {
	const expected = expectedFolder(userData);
	if (
		expected &&
		projects.some(
			project =>
				project.scope === 'standalone' && project.canonicalRoot === expected,
		)
	) {
		try {
			mkdirSync(expected, {mode: 0o700});
		} catch {
			// Already there, or the lookup reports the folder as unavailable.
		}
	}
	return projects.map(project => project.canonicalRoot);
}
type TrustConfirmation = (
	refusal: TrustRefusal,
	root: string,
) => Promise<boolean>;

export interface StandaloneWorkspace {
	project(): Promise<ProjectInfo>;
	verify(project: ProjectInfo): Promise<void>;
	// Runs before every Nanocoder launch, including the one that saves trust.
	verifyLaunch(project: ProjectInfo): Promise<void>;
	// The app's folder and anything inside it, whether or not its project exists yet.
	reserves(root: string): boolean;
	// Wraps the native question: only the app's own empty folder skips it (DEC-62).
	confirmTrust(ask: TrustConfirmation): TrustConfirmation;
}

interface AutoTrust {
	root: string;
	dev: number;
	ino: number;
}

export function createStandaloneWorkspace(options: {
	store: DesktopStore;
	userData: string;
}): StandaloneWorkspace {
	let queue: Promise<unknown> = Promise.resolve();
	// The folder trusted without asking, checked again just before trust is saved.
	let autoTrusted: AutoTrust | undefined;
	const serial = <T>(work: () => Promise<T>): Promise<T> => {
		const next = queue.then(work, work);
		queue = next.catch(() => undefined);
		return next;
	};
	const stored = () =>
		options.store.projects
			.list()
			.find(project => project.scope === 'standalone');
	const saved = (project: ProjectInfo) => {
		options.store.projects.save(project);
		return options.store.projects.get(project.id) ?? project;
	};
	const reserves = (root: string) => {
		const expected = expectedFolder(options.userData);
		return (
			insideStandalone(root, options.store.projects.list()) ||
			(expected !== undefined && isInside(root, [expected]))
		);
	};
	const emptyFolder = async (root: string) => {
		const info = await lstat(root);
		if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
		if ((await readdir(root)).length !== 0) return undefined;
		return {root, dev: info.dev, ino: info.ino};
	};
	const verify = async (project: ProjectInfo) => {
		const changed = new IpcFailure(
			'DENIED',
			'The standalone workspace changed; open it again',
		);
		if (project.scope !== 'standalone') throw changed;
		const pending = autoTrusted;
		autoTrusted = undefined;
		const folder = await prepareStandaloneFolder(options.userData);
		const current = stored();
		if (
			current?.id !== project.id ||
			current.canonicalRoot !== folder ||
			project.canonicalRoot !== folder ||
			project.sessionCwd !== folder
		)
			throw changed;
		if (!pending) return;
		const now = await emptyFolder(folder).catch(() => undefined);
		if (
			pending.root !== folder ||
			now?.dev !== pending.dev ||
			now.ino !== pending.ino
		)
			throw changed;
	};
	return {
		project: () =>
			serial(async () => {
				let expected: string;
				try {
					expected = path.join(await canonicalPath(options.userData), FOLDER);
				} catch {
					throw unsafe();
				}
				// Checked before preparing, so a project's own folder is never tightened.
				if (
					options.store.projects
						.list()
						.some(
							project =>
								project.scope === 'project' &&
								isInside(project.canonicalRoot, [expected]),
						)
				)
					throw new IpcFailure(
						'DENIED',
						'A project already uses the standalone workspace folder',
					);
				const folder = await prepareStandaloneFolder(options.userData);
				const existing = stored();
				if (existing?.canonicalRoot === folder) return existing;
				if (existing)
					return saved({
						...existing,
						canonicalRoot: folder,
						sessionCwd: folder,
						trusted: false,
					});
				const now = new Date().toISOString();
				return saved({
					id: randomUUID(),
					canonicalRoot: folder,
					sessionCwd: folder,
					displayName: 'Standalone',
					trusted: false,
					defaultMode: options.store.getSettings().defaultMode,
					lastOpenedAt: now,
					createdAt: now,
					availability: 'available',
					scope: 'standalone',
				});
			}),
		confirmTrust: ask => async (refusal, root) => {
			autoTrusted = undefined;
			// Only a folder Nanocoder has never trusted, never one that changed or needs re-approval.
			if (
				refusal.reason === 'not-trusted' &&
				refusal.reviewed?.status === 'not-trusted' &&
				stored()?.canonicalRoot === root
			) {
				try {
					const folder = await prepareStandaloneFolder(options.userData);
					const empty = folder === root ? await emptyFolder(folder) : undefined;
					if (empty) {
						autoTrusted = empty;
						return true;
					}
				} catch {
					// An unusable folder falls back to the question.
				}
			}
			return ask(refusal, root);
		},
		verify,
		verifyLaunch: async project => {
			if (project.scope === 'standalone') return verify(project);
			if (reserves(project.canonicalRoot)) throw reservedFolder();
		},
		reserves,
	};
}
