import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { useToken, useEncrypt } from './security.js';
import { appState } from './app-state.js';
import { decodeToken } from '#lib/rest/middlewares/session-user.js';
import type { Request } from '#lib/types.js';

// security.test.ts mocks jsonwebtoken; these tests sign and verify real tokens.
const SECRET = 'a-test-secret-that-is-long-enough-123';

const setEnv = (security: Record<string, unknown> = {}, secret = SECRET) =>
	appState({ env: { SECRET: secret, security } } as never);

describe('tokens, with the real jsonwebtoken', () => {
	beforeEach(() => setEnv());
	afterEach(() => setEnv({}, ''));

	it('signs with HS256 and an expiry by default, and verifies its own tokens', async () => {
		const { sign, verify } = await useToken();
		const token = (await sign({ user: 1 }))!;
		const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
		expect(header.alg).toBe('HS256');
		const claims = (await verify(token)) as Record<string, number>;
		expect(claims.user).toBe(1);
		expect(claims.exp).toBeGreaterThan(claims.iat);
	});

	it('follows security.tokenExpiresIn, and false means no expiry', async () => {
		setEnv({ tokenExpiresIn: 60 });
		const short = jwt.decode((await (await useToken()).sign({ a: 1 }))!) as Record<string, number>;
		expect(short.exp - short.iat).toBe(60);
		setEnv({ tokenExpiresIn: false });
		expect(jwt.decode((await (await useToken()).sign({ a: 1 }))!)).not.toHaveProperty('exp');
	});

	it('keeps an expiry the payload sets itself', async () => {
		const exp = Math.floor(Date.now() / 1000) + 30;
		const token = (await (await useToken()).sign({ a: 1, exp }))!;
		expect((jwt.decode(token) as Record<string, number>).exp).toBe(exp);
	});

	it('rejects expired, tampered, unsigned and other-algorithm tokens', async () => {
		const { verify } = await useToken();
		const expired = jwt.sign({ a: 1, exp: Math.floor(Date.now() / 1000) - 10 }, SECRET);
		const tampered = jwt
			.sign({ a: 1 }, SECRET)
			.replace(/\.[^.]+\./, `.${Buffer.from('{"a":2}').toString('base64url')}.`);
		const unsigned = jwt.sign({ a: 1 }, null as never, { algorithm: 'none' });
		const hs512 = jwt.sign({ a: 1 }, SECRET, { algorithm: 'HS512' });
		const otherSecret = jwt.sign({ a: 1 }, 'another-secret-of-sufficient-length-000');
		for (const token of [expired, tampered, unsigned, hs512, otherSecret, 'not-a-token']) {
			expect(await verify(token)).toBeUndefined();
		}
	});

	it('signs and verifies nothing without a secret', async () => {
		const token = jwt.sign({ a: 1 }, SECRET);
		setEnv({}, '');
		const { sign, verify } = await useToken();
		expect(await sign({ a: 1 })).toBeUndefined();
		expect(await verify(token)).toBeUndefined();
	});
});

describe('decodeToken (session user)', () => {
	beforeEach(() => setEnv());
	afterEach(() => setEnv({}, ''));

	it('sets the user and the tenant from a valid token', async () => {
		const token = (await (await useToken()).sign({ id: 7, tenant: 'acme' }))!;
		const req = { context: { query: {} } } as unknown as Request;
		await decodeToken(token, req);
		expect(req.currentUser).toMatchObject({ id: 7, tenant: 'acme' });
		expect(req.context).toMatchObject({ query: {}, tenant: 'acme' });
	});

	it('creates the context when there is none, with an empty tenant if the token has none', async () => {
		const token = (await (await useToken()).sign({ id: 7 }))!;
		const req = {} as Request;
		await decodeToken(token, req);
		expect(req.context).toEqual({ tenant: '' });
	});

	it('leaves the request alone for an invalid token', async () => {
		const req = { context: {} } as unknown as Request;
		await decodeToken(
			jwt.sign({ id: 7, tenant: 'acme' }, 'wrong-secret-wrong-secret-wrong-secret'),
			req
		);
		expect(req.currentUser).toBeUndefined();
		expect(req.context).toEqual({});
	});
});

describe('password hashes', () => {
	it('refuses malformed stored hashes instead of throwing', async () => {
		const { verify } = await useEncrypt();
		for (const stored of ['', 'nodot', '.salt', 'zz.salt', 'abcd.salt']) {
			expect(await verify('pw', stored)).toBe(false);
		}
	});
});
