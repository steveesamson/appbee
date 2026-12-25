import { expect, describe, it, beforeAll, afterAll } from 'vitest';
import {
	useEncrypt,
	useToken,
	checkSecretStrength,
	normalizeSecurity,
	useSecurity
} from './security.js';
import { vi } from 'vitest';
import { appState, workerState } from '$lib/tools/app-state.js';
import { clearMocks, mockModules, fixture } from '@testapp/index.js';

describe('security.js', () => {
	beforeAll(() => {
		mockModules();
	});
	afterAll(() => {
		clearMocks();
	});

	describe('Token', async () => {
		const { sign, verify } = await useToken();
		it('should be defined', async () => {
			expect(sign).toBeDefined();
			expect(verify).toBeDefined();
			expect(sign).toBeTypeOf('function');
			expect(verify).toBeTypeOf('function');
		});
		it('should sign input', async () => {
			const output = await sign({ a: 'a' });
			expect(output).toBe('signed');
		});
		it('should verify input', async () => {
			const output = await verify('a.token');
			expect(output).toBe('verified');
		});
		it('should return null verify on wrong secret', async () => {
			appState({ env: fixture({ SECRET: 'secret' }) });
			const output = await verify('a.token');
			expect(output).toBeNull();
		});
	});
	describe('Encrypt', async () => {
		const { hash, verify } = await useEncrypt();
		it('should be defined', () => {
			expect(hash).toBeDefined();
			expect(verify).toBeDefined();
			expect(hash).toBeTypeOf('function');
			expect(verify).toBeTypeOf('function');
		});
		it('should hash/verify input', async () => {
			const output = await hash('string');
			expect(output).toBe(output);
			const clear = await verify('string', output!);
			expect(clear).toBe(true);
		});
		it('should false for verify with wrong hash', async () => {
			const clear = await verify(
				'string',
				'3d3ba546d3f60cc488cdf7edef3dc306f087732d86a7d119386273c18b699228671383f6181e6307daa06006f514bc4e9932541b63afc80e43a81b0ebef0a0ae.2620c793afbee'
			);
			expect(clear).toBe(false);
		});
	});

	describe('checkSecretStrength', () => {
		it('refuses a short secret in production and warns elsewhere', () => {
			expect(() => checkSecretStrength('short', true)).toThrowError(/at least 32/);
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			expect(() => checkSecretStrength('short', false)).not.toThrow();
			expect(warn).toHaveBeenCalled();
			warn.mockRestore();
		});
		it('accepts a long secret, and leaves a missing one to the token code', () => {
			expect(() => checkSecretStrength('x'.repeat(32), true)).not.toThrow();
			expect(() => checkSecretStrength(undefined, true)).not.toThrow();
		});
	});

	describe('normalizeSecurity', () => {
		it('keeps a keyed config as it is', () => {
			const config = {
				core: { secret: 's', tokenExpiresIn: '2h' },
				acme: { bucket: 'acme' }
			};
			expect(normalizeSecurity(config)).toBe(config);
		});
		it('reads a flat config as core, with a deprecation warning', () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const config = { secret: 's', supportEmail: 'help@example.com' };
			expect(normalizeSecurity(config)).toEqual({ core: config });
			expect(warn).toHaveBeenCalled();
			warn.mockRestore();
		});
		it('gives an empty core when there is no config', () => {
			expect(normalizeSecurity(undefined)).toEqual({ core: {} });
			expect(normalizeSecurity({})).toEqual({ core: {} });
		});
		it('refuses secret or tokenExpiresIn on a tenant', () => {
			expect(() =>
				normalizeSecurity({ core: { secret: 's' }, acme: { secret: 't' } })
			).toThrowError(/security\.acme: secret belong on core only/);
			expect(() =>
				normalizeSecurity({ core: { secret: 's' }, acme: { tokenExpiresIn: '1h' } })
			).toThrowError(/tokenExpiresIn belong on core only/);
		});
		it('refuses a tenant that is not an object', () => {
			expect(() => normalizeSecurity({ core: { secret: 's' }, acme: 'x' })).toThrowError(
				/security\.acme must be an object/
			);
		});
	});

	describe('useSecurity', () => {
		const securityConfig = {
			core: { secret: 's', bucket: 'core-bucket' },
			acme: { bucket: 'acme-bucket' }
		};
		let original: ReturnType<typeof appState>['env'];
		beforeAll(() => {
			original = appState().env;
		});
		afterAll(() => {
			appState({ env: original });
			workerState({ env: undefined as never });
		});
		it('returns core in a single-tenant app, whatever the tenant', () => {
			appState({ env: fixture({ isMultitenant: false, securityConfig }) });
			expect(useSecurity()).toBe(securityConfig.core);
			expect(useSecurity('acme')).toBe(securityConfig.core);
		});
		it("returns the tenant's own entry in a multi-tenant app", () => {
			appState({ env: fixture({ isMultitenant: true, securityConfig }) });
			expect(useSecurity<{ bucket: string }>('acme').bucket).toBe('acme-bucket');
		});
		it('never falls back to core in a multi-tenant app', () => {
			appState({ env: fixture({ isMultitenant: true, securityConfig }) });
			expect(() => useSecurity()).toThrowError(/must name the tenant/);
			expect(() => useSecurity('globex')).toThrowError(/no settings for tenant "globex"/);
		});
		it('works in the worker', () => {
			const server = appState().env;
			appState({ env: undefined as never });
			workerState({ env: { isMultitenant: false, securityConfig } as never });
			expect(useSecurity()).toBe(securityConfig.core);
			appState({ env: server });
		});
		it('throws before the configuration is loaded', () => {
			appState({ env: fixture({ securityConfig: undefined }) });
			expect(() => useSecurity()).toThrowError(/not loaded yet/);
		});
	});
});
