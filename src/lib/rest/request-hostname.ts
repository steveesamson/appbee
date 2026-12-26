import type { IncomingMessage } from 'node:http';

/** Express's "trust proxy fn": whether the proxy at this address, `hop` steps away, is trusted. */
export type TrustProxy = (address: string, hop: number) => boolean;

/**
 * The hostname a socket connected to, read from its handshake as Express's `req.hostname` reads a
 * request: X-Forwarded-Host counts only when `trustProxy` trusts the sender. No port, lower case,
 * '' without a Host.
 */
export const socketHostname = (request: IncomingMessage, trust: TrustProxy): string => {
	const forwarded = request.headers['x-forwarded-host'];
	const trusted = forwarded && trust(request.socket.remoteAddress ?? '', 0);
	const host = trusted ? `${forwarded}`.split(',')[0].trim() : (request.headers.host ?? '');
	return host.replace(/:\d*$/, '').toLowerCase();
};
