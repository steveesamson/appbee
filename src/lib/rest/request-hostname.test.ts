import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { socketHostname } from './request-hostname.js';

const handshake = (headers: Record<string, string>) =>
	({ headers, socket: { remoteAddress: '10.0.0.1' } }) as unknown as IncomingMessage;
const nobody = () => false;
const proxy = (address: string) => address === '10.0.0.1';

describe('request-hostname.js', () => {
	it.each([
		['acme.example.com', 'acme.example.com'],
		['Acme.Example.com:8443', 'acme.example.com'],
		['[::1]:8000', '[::1]']
	])('reads %s as %s', (host, expected) => {
		expect(socketHostname(handshake({ host }), nobody)).toBe(expected);
	});
	it('is empty without a Host', () => {
		expect(socketHostname(handshake({}), nobody)).toBe('');
	});
	it('takes X-Forwarded-Host from a trusted proxy only', () => {
		const request = handshake({
			host: 'internal:8000',
			'x-forwarded-host': 'acme.example.com, inner.proxy'
		});
		expect(socketHostname(request, proxy)).toBe('acme.example.com');
		expect(socketHostname(request, nobody)).toBe('internal');
	});
});
