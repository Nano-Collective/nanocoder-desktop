export type PageCheck =
	| {allowed: true; local: boolean}
	| {allowed: false; reason: 'scheme' | 'public-off' | 'private' | 'invalid'};

function privateIpv4([a, b]: number[]): boolean {
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168)
	);
}

// By name only: a public name that resolves to a private address is not caught here.
function isPrivateHost(host: string): boolean {
	if (/^\d+(\.\d+){3}$/.test(host))
		return privateIpv4(host.split('.').map(Number));
	if (host.startsWith('[')) {
		const address = host.slice(1, -1);
		const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
		if (mapped) {
			const [high, low] = [mapped[1], mapped[2]].map(part =>
				Number.parseInt(part, 16),
			);
			return privateIpv4([high >> 8, high & 255, low >> 8, low & 255]);
		}
		return (
			address === '::' || /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(address)
		);
	}
	return /(^|\.)(local|internal)\.?$/.test(host);
}

export function isLoopbackPage(value: string): boolean {
	const result = checkPage(value, {publicSites: false});
	return result.allowed && result.local;
}

export function checkPage(
	value: string,
	options: {publicSites: boolean},
): PageCheck {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return {allowed: false, reason: 'invalid'};
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:')
		return {allowed: false, reason: 'scheme'};
	if (url.username !== '' || url.password !== '')
		return {allowed: false, reason: 'invalid'};
	const host = url.hostname;
	// localhost, localhost. and names under .localhost all resolve to loopback.
	if (
		/(^|\.)localhost\.?$/.test(host) ||
		host === '[::1]' ||
		/^127(\.\d{1,3}){3}$/.test(host)
	)
		return {allowed: true, local: true};
	if (isPrivateHost(host)) return {allowed: false, reason: 'private'};
	return options.publicSites
		? {allowed: true, local: false}
		: {allowed: false, reason: 'public-off'};
}

export function pageOrigin(value: string): string | null {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:'
			? url.origin
			: null;
	} catch {
		return null;
	}
}

export function pageSecurity(
	value: string,
): 'local' | 'secure' | 'insecure' | null {
	const check = checkPage(value, {publicSites: true});
	if (!check.allowed) return null;
	if (check.local) return 'local';
	return new URL(value).protocol === 'https:' ? 'secure' : 'insecure';
}
