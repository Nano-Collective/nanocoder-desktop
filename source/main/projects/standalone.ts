import {randomUUID} from 'node:crypto';
import {constants, mkdirSync} from 'node:fs';
import {lstat, mkdir, open, readdir} from 'node:fs/promises';
import path from 'node:path';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {ProjectLaunchPolicy} from '@/main/nanocoder/supervisor';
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
				if ((info.mode & 0o777) !== 0o700) await handle.chmod(0o700);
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
		) &&
		!projects.some(
			project =>
				project.scope === 'project' &&
				isInside(project.canonicalRoot, [expected]),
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

export interface StandaloneWorkspace {
	project(): Promise<ProjectInfo>;
	verify(project: ProjectInfo): Promise<void>;
	// Bound to one launch attempt so concurrent projects cannot clear or reuse automatic trust (DEC-62).
	forLaunch(project: ProjectInfo): ProjectLaunchPolicy;
	// Relocates an existing standalone row when userData moved; lookupRoots awaits the same move.
	relocate(): Promise<void>;
	// Awaits any relocation before returning untrusted roots for runtime discovery.
	lookupRoots(): Promise<string[]>;
	// The app's folder and anything inside it, whether or not its project exists yet.
	reserves(root: string): boolean;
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
	let relocation: Promise<void> | undefined;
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
	const expectedPath = async () => {
		try {
			return path.join(await canonicalPath(options.userData), FOLDER);
		} catch {
			throw unsafe();
		}
	};
	const occupiedByProject = (expected: string) =>
		options.store.projects
			.list()
			.some(
				project =>
					project.scope === 'project' &&
					isInside(project.canonicalRoot, [expected]),
			);
	const verify = async (project: ProjectInfo, pending?: AutoTrust) => {
		const changed = new IpcFailure(
			'DENIED',
			'The standalone workspace changed; open it again',
		);
		if (project.scope !== 'standalone') throw changed;
		const expected = await expectedPath();
		const current = stored();
		if (
			current?.id !== project.id ||
			current.canonicalRoot !== expected ||
			project.canonicalRoot !== expected ||
			project.sessionCwd !== expected
		)
			throw changed;
		// Checked before preparing, so a colliding project's folder is never tightened.
		if (occupiedByProject(expected))
			throw new IpcFailure(
				'DENIED',
				'A project already uses the standalone workspace folder',
			);
		const folder = await prepareStandaloneFolder(options.userData);
		const after = stored();
		if (
			after?.id !== project.id ||
			after.canonicalRoot !== folder ||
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
	const ensureProject = (createIfMissing: boolean) =>
		serial(async () => {
			if (!createIfMissing && !stored()) return undefined;
			const expected = await expectedPath();
			// Checked before preparing, so a project's own folder is never tightened.
			if (occupiedByProject(expected))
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
			if (!createIfMissing) return undefined;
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
		});
	const relocate = (): Promise<void> => {
		const current = stored();
		if (!current || current.canonicalRoot === expectedFolder(options.userData))
			return Promise.resolve();
		if (!relocation) {
			const pending = ensureProject(false)
				.then(() => undefined)
				.finally(() => {
					if (relocation === pending) relocation = undefined;
				});
			// Keep the rejection for awaiting lookups while avoiding unhandled startup rejections.
			pending.catch(() => undefined);
			relocation = pending;
		}
		return relocation;
	};
	return {
		project: async () => {
			const project = await ensureProject(true);
			if (!project) throw unsafe();
			return project;
		},
		verify: project => verify(project),
		forLaunch: project => {
			let autoTrusted: AutoTrust | undefined;
			return {
				confirmTrust: ask => async (refusal, root) => {
					autoTrusted = undefined;
					// Only a standalone launch whose empty folder Nanocoder has never trusted skips the prompt (DEC-62).
					if (
						project.scope === 'standalone' &&
						project.canonicalRoot === root &&
						refusal.reason === 'not-trusted' &&
						refusal.reviewed?.status === 'not-trusted' &&
						stored()?.canonicalRoot === root
					) {
						try {
							const expected = await expectedPath();
							if (expected === root && !occupiedByProject(expected)) {
								const folder = await prepareStandaloneFolder(options.userData);
								const empty =
									folder === root ? await emptyFolder(folder) : undefined;
								if (empty) {
									autoTrusted = empty;
									return true;
								}
							}
						} catch {
							// An unusable folder falls back to the question.
						}
					}
					return ask(refusal, root);
				},
				verifyLaunch: async () => {
					if (project.scope !== 'standalone') {
						if (reserves(project.canonicalRoot)) throw reservedFolder();
						return;
					}
					const pending = autoTrusted;
					autoTrusted = undefined;
					await verify(project, pending);
				},
			};
		},
		relocate,
		lookupRoots: async () => {
			await relocate();
			return runtimeLookupRoots(
				options.store.projects.list(),
				options.userData,
			);
		},
		reserves,
	};
}
