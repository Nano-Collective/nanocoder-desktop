const STABLE_RELEASE =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

// The first release with `nanocoder trust --status --json` and `trust --grant` (nanocoder#1908).
const TRUST_COMMAND_MIN_VERSION = '1.32.0';

export function parseStableRelease(
	value: string,
): readonly [number, number, number] | undefined {
	const match = STABLE_RELEASE.exec(value);
	if (!match) return undefined;
	const major = Number(match[1]);
	const minor = Number(match[2]);
	const patch = Number(match[3]);
	return Number.isSafeInteger(major) &&
		Number.isSafeInteger(minor) &&
		Number.isSafeInteger(patch)
		? [major, minor, patch]
		: undefined;
}

export function compareStableReleases(
	left: readonly [number, number, number],
	right: readonly [number, number, number],
): number {
	for (let i = 0; i < 3; i++) {
		if (left[i] !== right[i]) return left[i] - right[i];
	}
	return 0;
}

export function releaseAtLeast(
	version: string | null,
	minimum: string,
): boolean {
	const parsed = version === null ? undefined : parseStableRelease(version);
	const floor = parseStableRelease(minimum);
	return (
		parsed !== undefined &&
		floor !== undefined &&
		compareStableReleases(parsed, floor) >= 0
	);
}

export function supportsTrustCommand(version: string | null): boolean {
	return releaseAtLeast(version, TRUST_COMMAND_MIN_VERSION);
}
