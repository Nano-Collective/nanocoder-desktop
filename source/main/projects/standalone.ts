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

// Standalone threads run in an empty folder the app owns inside its data folder (DEC-61).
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
	let expected: string | undefined;
	try {
		expected = path.join(canonicalPathSync(userData), FOLDER);
	} catch {
		expected = undefined;
	}
	if (
		projects.some(
			project =>
				project.scope === 'standalone' && project.canonicalRoot === expected,
		)
	) {
		try {
			mkdirSync(expected as string, {mode: 0o700});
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
	// Wraps the native question: only the app's own empty folder skips it (DEC-61).
	confirmTrust(ask: TrustConfirmation): TrustConfirmation;
}

export function createStandaloneWorkspace(options: {
	store: DesktopStore;
	userData: string;
}): StandaloneWorkspace {
	let queue: Promise<unknown> = Promise.resolve();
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
	return {
		project: () =>
			serial(async () => {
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
			// Only a folder Nanocoder has never trusted, never one that changed or needs re-approval.
			if (
				refusal.reason === 'not-trusted' &&
				refusal.reviewed?.status === 'not-trusted' &&
				stored()?.canonicalRoot === root
			) {
				try {
					const folder = await prepareStandaloneFolder(options.userData);
					if (folder === root && (await readdir(folder)).length === 0)
						return true;
				} catch {
					// An unusable folder falls back to the question.
				}
			}
			return ask(refusal, root);
		},
		verify: async project => {
			const changed = new IpcFailure(
				'DENIED',
				'The standalone workspace changed; open it again',
			);
			if (project.scope !== 'standalone') throw changed;
			const folder = await prepareStandaloneFolder(options.userData);
			const current = stored();
			if (
				current?.id !== project.id ||
				current.canonicalRoot !== folder ||
				project.canonicalRoot !== folder ||
				project.sessionCwd !== folder
			)
				throw changed;
		},
	};
}
