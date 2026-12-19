import {realpath, realpathSync} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';

export const canonicalPathSync = (file: string): string =>
	realpathSync.native(file);

export const canonicalPath = promisify(realpath.native);

// Filesystem callers use native realpath to resolve symlinks and case aliases.
export function isInside(
	child: string,
	roots: readonly string[],
	platform: NodeJS.Platform = process.platform,
): boolean {
	const flavour = platform === 'win32' ? path.win32 : path.posix;
	const normalise = (value: string) => {
		const normal = flavour.normalize(value);
		return platform === 'win32' ? normal.toLowerCase() : normal;
	};
	if (!flavour.isAbsolute(child)) return false;
	const target = normalise(child);
	return roots.some(root => {
		if (!flavour.isAbsolute(root)) return false;
		const parent = normalise(root);
		if (flavour.parse(parent).root !== flavour.parse(target).root) return false;
		const relative = flavour.relative(parent, target);
		return (
			relative !== '..' &&
			!relative.startsWith(`..${flavour.sep}`) &&
			!flavour.isAbsolute(relative)
		);
	});
}

// Known Nix profile directories in fixed precedence order, never PATH.
export function nixLinuxCandidates(
	names: readonly string[],
	env: NodeJS.ProcessEnv,
	home: string,
): string[] {
	const results: string[] = [];
	const dirs = [
		'/run/current-system/sw/bin',
		'/nix/var/nix/profiles/default/bin',
	];
	if (
		env.USER &&
		env.USER !== '.' &&
		env.USER !== '..' &&
		/^[A-Za-z0-9._-]+$/u.test(env.USER)
	)
		dirs.push(`/etc/profiles/per-user/${env.USER}/bin`);
	if (path.posix.isAbsolute(home))
		dirs.push(path.posix.join(home, '.nix-profile', 'bin'));
	for (const name of names)
		for (const dir of dirs) results.push(path.posix.join(dir, name));
	return results;
}
