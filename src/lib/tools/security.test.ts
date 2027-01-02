import { expect, describe, it, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import {
	useEncrypt,
	useHash,
	useToken,
	checkSecretStrength,
	normalizeSecurity,
	readTokenSecret,
	useSecurity
} from './security.js';
import { vi, type MockInstance } from 'vitest';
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
	describe('Hash', async () => {
		const { hash, verify } = await useHash();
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

	describe('previousEncryptionKeys', () => {
		const core = { tokenSecret: 't'.repeat(32), encryptionKey: 'e'.repeat(32) };
		it('may be left out, empty or a list of keys', () => {
			for (const more of [{}, { previousEncryptionKeys: [] }, { previousEncryptionKeys: ['k'] }]) {
				expect(readTokenSecret({ ...core, ...more })).toBe(core.tokenSecret);
			}
		});
		it('stops the app when it is anything else', () => {
			for (const previousEncryptionKeys of ['key', [''], [undefined], null]) {
				expect(() => readTokenSecret({ ...core, previousEncryptionKeys })).toThrow(
					'must be a list of keys'
				);
			}
		});
		it('belongs on core only', () => {
			expect(() => normalizeSecurity({ core, acme: { previousEncryptionKeys: ['k'] } })).toThrow(
				'previousEncryptionKeys belong on core only'
			);
		});
	});

	describe('Encrypt', async () => {
		const { encrypt, decrypt, reencrypt } = await useEncrypt();
		const KEY = 'an-encryption-key-of-32-characters!!';
		const withKey = (encryptionKey?: unknown, ...previousEncryptionKeys: string[]) =>
			appState({
				env: fixture({ SECRET: 'secret', security: { encryptionKey, previousEncryptionKeys } })
			});
		let original: ReturnType<typeof appState>['env'];
		beforeAll(() => {
			original = appState().env;
		});
		beforeEach(() => {
			withKey(KEY);
		});
		afterAll(() => {
			appState({ env: original });
			workerState({ env: undefined as never });
		});

		it.each(['s3cret', '', 'pässwörd 🔐', 'x'.repeat(5000)])(
			'gives back what it encrypted',
			async (plain) => {
				const stored = await encrypt(plain);
				if (plain) expect(stored).not.toContain(plain);
				expect(stored).toMatch(/^v1\.[\w-]+$/);
				expect(await decrypt(stored)).toBe(plain);
			}
		);
		it('still reads a value stored by the first version', async () => {
			expect(await decrypt('v1.AAECAwQFBgcICQoLCG7fSUzhOoKl5JVyhynbjeCi8w63aw')).toBe('s3cret');
		});
		it('has the length the docs give', async () => {
			for (const size of [0, 1, 20, 100]) {
				const stored = await encrypt('x'.repeat(size));
				expect(stored).toHaveLength(3 + Math.ceil(((size + 28) * 4) / 3));
			}
		});
		it('encrypts the same text differently each time', async () => {
			expect(await encrypt('s3cret')).not.toBe(await encrypt('s3cret'));
		});
		it('refuses a value that was changed, wherever the change is', async () => {
			const stored = await encrypt('s3cret');
			const sealed = Buffer.from(stored.slice(3), 'base64url');
			for (let i = 0; i < sealed.length; i++) {
				const changed = Buffer.from(sealed);
				changed[i] ^= 1;
				await expect(decrypt(`v1.${changed.toString('base64url')}`)).rejects.toThrow(
					'value was changed'
				);
			}
			await expect(decrypt(stored.slice(0, 20))).rejects.toThrow('value was changed');
			await expect(decrypt('v1.')).rejects.toThrow('value was changed');
		});
		it('refuses another key', async () => {
			const stored = await encrypt('s3cret');
			withKey('another-encryption-key-of-32-chars!!');
			await expect(decrypt(stored)).rejects.toThrow('encryptionKey is a different one');
		});
		it('reads what a previous key encrypted, and encrypts with the current one only', async () => {
			const [NEW, OLDER] = ['a-new-encryption-key-of-32-chars!!!', 'the-oldest-key'];
			withKey(OLDER);
			const oldest = await encrypt('first');
			withKey(KEY);
			const old = await encrypt('second');
			withKey(NEW, KEY, OLDER);
			expect(await decrypt(oldest)).toBe('first');
			expect(await decrypt(old)).toBe('second');
			const made = await encrypt('third');
			withKey(NEW);
			expect(await decrypt(made)).toBe('third');
			await expect(decrypt(old)).rejects.toThrow('encryptionKey is a different one');
		});
		it('re-encrypts only what the current key did not make', async () => {
			const NEW = 'a-new-encryption-key-of-32-chars!!!';
			const old = await encrypt('s3cret');
			withKey(NEW, KEY);
			const moved = await reencrypt(old);
			expect(moved).not.toBe(old);
			// Again, as after a command that was stopped halfway.
			expect(await reencrypt(moved)).toBe(moved);
			withKey(NEW);
			expect(await decrypt(moved)).toBe('s3cret');
			await expect(reencrypt(old)).rejects.toThrow('encryptionKey is a different one');
			await expect(reencrypt('s3cret')).rejects.toThrow('not made by encrypt');
		});
		it('refuses what encrypt did not make, plain text and hashes included', async () => {
			const { hash } = await useHash();
			for (const stored of ['', 's3cret', await hash('s3cret'), undefined, null]) {
				await expect(decrypt(stored as string)).rejects.toThrow('not made by encrypt');
			}
		});
		it('refuses to encrypt anything but a string', async () => {
			for (const plain of [undefined, null, 5, {}]) {
				await expect(encrypt(plain as unknown as string)).rejects.toThrow('must be a string');
			}
		});
		it('needs its own key, and never falls back to the token secret', async () => {
			const stored = await encrypt('s3cret');
			for (const missing of [undefined, '', 5]) {
				withKey(missing);
				await expect(encrypt('s3cret')).rejects.toThrow('set encryptionKey on core');
				await expect(decrypt(stored)).rejects.toThrow('set encryptionKey on core');
			}
		});
		it('reads in the worker what the server encrypted', async () => {
			const stored = await encrypt('s3cret');
			appState({ env: undefined as never });
			workerState({ env: { security: { encryptionKey: KEY } } as never });
			expect(await decrypt(stored)).toBe('s3cret');
		});
	});

	describe('checkSecretStrength', () => {
		it('names encryptionKey when that is the short one', () => {
			expect(() => checkSecretStrength('short', true, 'encryptionKey')).toThrowError(
				/security\.encryptionKey is 5 characters/
			);
		});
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

	describe('readTokenSecret', () => {
		const LONG = 'a-token-secret-of-32-characters!!!!!';
		let warn: MockInstance;
		beforeEach(() => {
			warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		});
		afterEach(() => {
			warn.mockRestore();
			vi.unstubAllEnvs();
		});
		const warnings = () => JSON.stringify(warn.mock.calls);

		it('gives tokenSecret, without a warning', () => {
			expect(readTokenSecret({ tokenSecret: LONG })).toBe(LONG);
			expect(warn).not.toHaveBeenCalled();
		});
		it('still gives secret, with a deprecation warning', () => {
			expect(readTokenSecret({ secret: LONG })).toBe(LONG);
			expect(warnings()).toContain('rename it to `tokenSecret`');
		});
		it('accepts both only when they are the same', () => {
			expect(readTokenSecret({ tokenSecret: LONG, secret: LONG })).toBe(LONG);
			expect(() => readTokenSecret({ tokenSecret: LONG, secret: 'other' })).toThrowError(
				/both tokenSecret and secret/
			);
		});
		it('gives nothing when there is neither', () => {
			expect(readTokenSecret({})).toBeUndefined();
		});
		it('stops a short one in production, by the name it was given', () => {
			vi.stubEnv('NODE_ENV', 'production');
			expect(() => readTokenSecret({ tokenSecret: 'short' })).toThrowError(
				/security\.tokenSecret is 5/
			);
			expect(() => readTokenSecret({ secret: 'short' })).toThrowError(/security\.secret is 5/);
			expect(() => readTokenSecret({ tokenSecret: LONG, encryptionKey: 'short' })).toThrowError(
				/security\.encryptionKey is 5/
			);
		});
	});

	describe('normalizeSecurity', () => {
		it('keeps a keyed config as it is', () => {
			const config = {
				core: { tokenSecret: 's', tokenExpiresIn: '2h' },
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
		it('refuses the settings of core on a tenant', () => {
			expect(() =>
				normalizeSecurity({ core: { tokenSecret: 's' }, acme: { tokenSecret: 't' } })
			).toThrowError(/security\.acme: tokenSecret belong on core only/);
			expect(() =>
				normalizeSecurity({ core: { tokenSecret: 's' }, acme: { tokenExpiresIn: '1h' } })
			).toThrowError(/tokenExpiresIn belong on core only/);
			expect(() =>
				normalizeSecurity({ core: { tokenSecret: 's' }, acme: { secret: 't' } })
			).toThrowError(/secret belong on core only/);
			expect(() =>
				normalizeSecurity({ core: { tokenSecret: 's' }, acme: { encryptionKey: 'k' } })
			).toThrowError(/encryptionKey belong on core only/);
		});
		it('refuses a tenant that is not an object', () => {
			expect(() => normalizeSecurity({ core: { tokenSecret: 's' }, acme: 'x' })).toThrowError(
				/security\.acme must be an object/
			);
		});
	});

	describe('useSecurity', () => {
		const securityConfig = {
			core: { tokenSecret: 's', bucket: 'core-bucket' },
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
