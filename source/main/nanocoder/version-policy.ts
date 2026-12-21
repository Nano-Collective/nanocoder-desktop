import type {VersionPolicyResult} from '@/shared/ipc';
import {
	compareStableReleases,
	parseStableRelease,
	releaseAtLeast,
	supportsTrustCommand,
} from '@/shared/version-policy';

// Provisional override-only development floor; raise to 1.32.0 when released (OQ-02).
export const MIN_NANOCODER_VERSION = '1.31.0';
// The release the desktop's integration tests and the bundled build run against (REL-02).
export const LAST_TESTED_VERSION = '1.32.0';

export function versionPolicy(
	version: string | null,
	bundledVersion?: string,
): VersionPolicyResult {
	if (version !== null && version === bundledVersion) {
		return {status: 'bundled', version, reason: null};
	}
	const parsed = version === null ? undefined : parseStableRelease(version);
	if (!parsed || version === null) {
		return {
			status: 'refused',
			version,
			reason: `Nanocoder must report a stable version at or above ${MIN_NANOCODER_VERSION}; found ${version ?? 'no version'}. Pre-release and unrecognised versions are not supported.`,
		};
	}
	if (!releaseAtLeast(version, MIN_NANOCODER_VERSION)) {
		return {
			status: 'refused',
			version,
			reason: `Nanocoder ${version} is below the minimum ${MIN_NANOCODER_VERSION}. Upgrade Nanocoder to a build with the required ACP directory trust check.`,
		};
	}
	if (requiresTrustPreflight(version))
		return {
			status: 'untested',
			version,
			reason: `Nanocoder ${version} requires an explicit NANOCODER_DESKTOP_CLI override and a verified ACP directory trust check. Compatibility is unverified; published 1.31.0 is not supported.`,
		};
	const lastTested = parseStableRelease(LAST_TESTED_VERSION);
	if (lastTested && compareStableReleases(parsed, lastTested) > 0) {
		return {
			status: 'untested',
			version,
			reason: `Nanocoder ${version} is newer than the tested ${LAST_TESTED_VERSION} release. Compatibility is unverified; missing features stay disabled.`,
		};
	}
	return {status: 'supported', version, reason: null};
}

export function requiresTrustPreflight(version: string | null): boolean {
	const parsed = version === null ? undefined : parseStableRelease(version);
	return parsed?.[0] === 1 && parsed[1] === 31;
}

// The first release that honours client mcpServers per session (nanocoder#1914).
export const MCP_SERVERS_MIN_VERSION = '1.32.0';

export function supportsClientMcpServers(version: string | null): boolean {
	return releaseAtLeast(version, MCP_SERVERS_MIN_VERSION);
}

// The first release that reads and echoes `nanocoder/disabledTools` per session (nanocoder#1915).
export const DISABLED_TOOLS_MIN_VERSION = '1.32.0';

export function supportsDisabledTools(version: string | null): boolean {
	return releaseAtLeast(version, DISABLED_TOOLS_MIN_VERSION);
}

export {supportsTrustCommand};
