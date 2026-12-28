import {randomUUID} from 'node:crypto';
import {constants, lstatSync, mkdirSync, type Stats} from 'node:fs';
import {type FileHandle, lstat, mkdir, open, readdir} from 'node:fs/promises';
import path from 'node:path';
import {IpcFailure} from '@/main/ipc/handle-request';
import type {RuntimeRoot} from '@/main/nanocoder/runtime';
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

interface StandaloneFs {
	canonicalPath: (file: string) => Promise<string>;
	canonicalPathSync: (file: string) => string;
	lstat: (file: string) => Promise<Stats>;
	lstatSync: (file: string) => Stats;
	mkdir: (file: string, options?: {mode?: number}) => Promise<unknown>;
	open: (file: string, flags: number) => Promise<FileHandle>;
}

const defaultFs: StandaloneFs = {
	canonicalPath,
	canonicalPathSync,
	lstat,
	lstatSync,
	mkdir,
	open,
};

const existingNative = async (
	folder: string,
	fsOps: Pick<StandaloneFs, 'canonicalPath' | 'lstat'>,
): Promise<string | undefined> => {
	try {
		if ((await fsOps.lstat(folder)).isSymbolicLink()) return undefined;
		return await fsOps.canonicalPath(folder);
	} catch {
		return undefined;
	}
};

const existingNativeSync = (
	folder: string,
	fsOps: Pick<StandaloneFs, 'canonicalPathSync' | 'lstatSync'>,
): string | undefined => {
	try {
		if (fsOps.lstatSync(folder).isSymbolicLink()) return undefined;
		return fsOps.canonicalPathSync(folder);
	} catch {
		return undefined;
	}
};

const expectedRootsSync = (
	userData: string,
	fsOps: Pick<StandaloneFs, 'canonicalPathSync' | 'lstatSync'> = defaultFs,
): {expected: string; roots: string[]} | undefined => {
	try {
		const expected = path.join(fsOps.canonicalPathSync(userData), FOLDER);
		const existing = existingNativeSync(expected, fsOps);
		const roots =
			existing && existing !== expected ? [expected, existing] : [expected];
		return {expected, roots};
	} catch {
		return undefined;
	}
};

// Standalone threads run in an empty folder the app owns inside its data folder (DEC-62).
export async function prepareStandaloneFolder(
	userData: string,
	fs?: Partial<StandaloneFs>,
): Promise<string> {
	const fsOps: StandaloneFs = {...defaultFs, ...fs};
	try {
		const folder = path.join(await fsOps.canonicalPath(userData), FOLDER);
		// Refuse an existing case alias (such as "Standalone" on macOS) before touching permissions.
		const existing = await existingNative(folder, fsOps);
		if (existing !== undefined && existing !== folder) throw unsafe();
		await fsOps.mkdir(folder, {mode: 0o700}).catch((error: unknown) => {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
		});
		if ((await fsOps.canonicalPath(folder)) !== folder) throw unsafe();
		if (process.platform === 'win32') {
			const info = await fsOps.lstat(folder);
			if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe();
		} else {
			// Opened without following links, so the checks and the chmod hit the same folder.
			const handle = await fsOps.open(
				folder,
				constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
			);
			try {
				const info = await handle.stat();
				if (!info.isDirectory() || info.uid !== process.getuid?.())
					throw unsafe();
				if ((await fsOps.canonicalPath(folder)) !== folder) throw unsafe();
				if ((info.mode & 0o777) !== 0o700) await handle.chmod(0o700);
			} finally {
				await handle.close();
			}
		}
		if ((await fsOps.canonicalPath(folder)) !== folder) throw unsafe();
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

// The standalone folder is required even during global runtime discovery.
export function runtimeLookupRoots(
	projects: readonly ProjectInfo[],
	userData: string,
	fs?: Partial<StandaloneFs>,
): RuntimeRoot[] {
	const fsOps: StandaloneFs = {...defaultFs, ...fs};
	const resolved = expectedRootsSync(userData, fsOps);
	if (
		resolved &&
		resolved.roots.length === 1 &&
		projects.some(
			project =>
				project.scope === 'standalone' &&
				project.canonicalRoot === resolved.expected,
		) &&
		!projects.some(
			project =>
				project.scope === 'project' &&
				isInside(project.canonicalRoot, resolved.roots),
		)
	) {
		try {
			mkdirSync(resolved.expected, {mode: 0o700});
		} catch {
			// Already there, or the lookup reports the folder as unavailable.
		}
	}
	return projects.map(project =>
		project.scope === 'project'
			? {recentProject: project.canonicalRoot}
			: project.canonicalRoot,
	);
}

export interface StandaloneWorkspace {
	project(): Promise<ProjectInfo>;
	verify(project: ProjectInfo): Promise<void>;
	// Bound to one launch attempt so concurrent projects cannot clear or reuse automatic trust (DEC-62).
	forLaunch(project: ProjectInfo): ProjectLaunchPolicy;
	// Relocates an existing standalone row when userData moved; lookupRoots awaits the same move.
	relocate(): Promise<void>;
	// Awaits any relocation before returning untrusted roots for runtime discovery.
	lookupRoots(): Promise<RuntimeRoot[]>;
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
	fs?: Partial<StandaloneFs>;
}): StandaloneWorkspace {
	const fsOps: StandaloneFs = {...defaultFs, ...options.fs};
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
		const resolved = expectedRootsSync(options.userData, fsOps);
		return (
			insideStandalone(root, options.store.projects.list()) ||
			(resolved !== undefined && isInside(root, resolved.roots))
		);
	};
	const emptyFolder = async (root: string) => {
		const info = await fsOps.lstat(root);
		if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
		if ((await readdir(root)).length !== 0) return undefined;
		return {root, dev: info.dev, ino: info.ino};
	};
	const expectedRoots = async () => {
		try {
			const expected = path.join(
				await fsOps.canonicalPath(options.userData),
				FOLDER,
			);
			const existing = await existingNative(expected, fsOps);
			const roots =
				existing && existing !== expected ? [expected, existing] : [expected];
			return {expected, roots};
		} catch {
			throw unsafe();
		}
	};
	const occupiedByProject = (roots: readonly string[]) =>
		options.store.projects
			.list()
			.some(
				project =>
					project.scope === 'project' && isInside(project.canonicalRoot, roots),
			);
	const verify = async (project: ProjectInfo, pending?: AutoTrust) => {
		const changed = new IpcFailure(
			'DENIED',
			'The standalone workspace changed; open it again',
		);
		if (project.scope !== 'standalone') throw changed;
		const {expected, roots} = await expectedRoots();
		const current = stored();
		if (
			current?.id !== project.id ||
			current.canonicalRoot !== expected ||
			project.canonicalRoot !== expected ||
			project.sessionCwd !== expected
		)
			throw changed;
		// Checked before preparing, so a colliding project's folder is never tightened.
		if (occupiedByProject(roots))
			throw new IpcFailure(
				'DENIED',
				'A project already uses the standalone workspace folder',
			);
		const folder = await prepareStandaloneFolder(options.userData, fsOps);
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
			const {roots} = await expectedRoots();
			// Checked before preparing, so a project's own folder is never tightened.
			if (occupiedByProject(roots))
				throw new IpcFailure(
					'DENIED',
					'A project already uses the standalone workspace folder',
				);
			const folder = await prepareStandaloneFolder(options.userData, fsOps);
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
		const resolved = expectedRootsSync(options.userData, fsOps);
		if (!current || current.canonicalRoot === resolved?.expected)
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
							const {expected, roots} = await expectedRoots();
							if (expected === root && !occupiedByProject(roots)) {
								const folder = await prepareStandaloneFolder(
									options.userData,
									fsOps,
								);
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
				fsOps,
			);
		},
		reserves,
	};
}
