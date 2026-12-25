import { scrypt, randomBytes, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import type { Token, Encrypt, Params } from '$lib/types.js';
import { appState, workerState } from '$lib/tools/app-state.js';

import { log } from '$lib/tools/logger.js';

const scryptAsync = promisify(scrypt);

/** Tokens expire after this long unless `security.tokenExpiresIn` says otherwise. */
const DEFAULT_TOKEN_TTL = '1d';
const ALGORITHM = 'HS256';

type SecurityEnv = {
	SECRET?: string;
	security?: Params;
	isMultitenant?: boolean;
	securityConfig?: Record<string, Params>;
};

/**
 * The security settings of this process: the server keeps them in appState(), the worker in
 * workerState(). Tokens read only appState() before, so in the worker they had no secret and
 * sign and verify always answered undefined.
 */
const securityEnv = (): SecurityEnv => {
	const { env: serverEnv } = appState();
	if (serverEnv) return serverEnv as SecurityEnv;
	const { env: workerEnv } = workerState();
	return (workerEnv ?? {}) as SecurityEnv;
};

const readSecret = (): string | undefined => {
	const { SECRET } = securityEnv();
	if (!SECRET) {
		log.error('security: no secret configured (config/security.ts `secret`); tokens are disabled.');
	}
	return SECRET;
};

/** Shortest secret accepted in production: 32 characters, as for an HS256 key. */
export const MIN_SECRET_LENGTH = 32;

/**
 * Checks the configured secret at startup. A short secret can be brute-forced offline from any
 * token, which lets an attacker sign tokens as anyone. In production (NODE_ENV=production) a
 * secret shorter than MIN_SECRET_LENGTH stops the app; elsewhere it is a warning.
 */
export const checkSecretStrength = (
	secret: unknown,
	production = process.env.NODE_ENV === 'production'
) => {
	if (typeof secret !== 'string' || secret.length === 0) {
		return;
	}
	if (secret.length < MIN_SECRET_LENGTH) {
		const message = `security.secret is ${secret.length} characters; use at least ${MIN_SECRET_LENGTH} random characters.`;
		if (production) {
			throw new Error(message);
		}
		log.warn(`security: ${message}`);
	}
};

/** Settings only `core` may hold: tokens use core's for every tenant. */
export const CORE_ONLY_SECURITY_KEYS = ['secret', 'tokenExpiresIn'] as const;

const isSettings = (value: unknown): value is Params =>
	!!value && typeof value === 'object' && !Array.isArray(value);

/** Stops a tenant's settings that aren't an object, or that hold settings only `core` may. */
export const assertTenantSecurity = (key: string, entry: unknown, source = `security.${key}`) => {
	if (!isSettings(entry)) {
		throw new Error(`${source} must be an object of settings.`);
	}
	const misplaced = CORE_ONLY_SECURITY_KEYS.filter((name) => name in entry);
	if (misplaced.length) {
		throw new Error(
			`${source}: ${misplaced.join(' and ')} belong on core only; tokens use core's for every tenant.`
		);
	}
};

/** Settings of tenants found through config/tenants.ts, kept from their last lookup. */
const tenantSecurity = new Map<string, Params>();

export const setTenantSecurity = (tenant: string, settings: Params | undefined) => {
	if (settings) {
		tenantSecurity.set(tenant, settings);
	} else {
		tenantSecurity.delete(tenant);
	}
};

export const clearTenantSecurity = () => tenantSecurity.clear();

/**
 * Reads config/security.ts into settings by key. The keyed form, `{ core: {...}, acme: {...} }`,
 * is kept as it is. A flat file, `{ secret, ... }`, is read as `core` and logs a deprecation
 * warning. A tenant holding `secret` or `tokenExpiresIn` stops the app, since the server would
 * otherwise ignore it without a word.
 */
export const normalizeSecurity = (config: unknown): Record<string, Params> => {
	if (!isSettings(config)) {
		return { core: {} };
	}
	if (!isSettings(config.core)) {
		if (Object.keys(config).length) {
			log.warn(
				'security: a flat config/security.ts is deprecated; put its settings under core: defineSecret({ core: { secret, ... } }).'
			);
		}
		return { core: config };
	}
	for (const [key, entry] of Object.entries(config)) {
		if (key === 'core') continue;
		assertTenantSecurity(key, entry);
	}
	return config;
};

/**
 * Your settings from config/security.ts. A single-tenant app always gets `core`, whatever the
 * tenant. A multi-tenant app gets the named tenant's entry, never `core`'s in its place: it throws
 * when no tenant is given or it has no settings. What config/tenants.ts gave for a tenant comes
 * before its entry in config/security.ts.
 */
export const useSecurity = <T extends object = Params>(tenant?: string): T => {
	const { securityConfig, isMultitenant } = securityEnv();
	if (!securityConfig) {
		throw new Error(
			'useSecurity: configuration is not loaded yet; call it inside handlers, jobs and functions, after serve or work.'
		);
	}
	if (!isMultitenant) {
		return securityConfig.core as T;
	}
	if (!tenant) {
		throw new Error(
			'useSecurity: a multi-tenant app must name the tenant, e.g. useSecurity(req.context.tenant).'
		);
	}
	const entry = tenantSecurity.get(tenant) ?? securityConfig[tenant];
	if (!entry) {
		throw new Error(
			`useSecurity: config/security.ts has no settings for tenant "${tenant}". For one found through config/tenants.ts, return its settings as security, and outside a request await useTenant first.`
		);
	}
	return entry as T;
};

const useToken = async (): Promise<Token> => {
		const { default: jwt } = await import('jsonwebtoken');
		return {
			async sign(load: Params): Promise<string | undefined> {
				const SECRET = readSecret();
				if (!SECRET) return undefined;
				try {
					// `security.tokenExpiresIn` may be a number of seconds, a string like "2h", or
					// false for tokens that never expire. A payload with its own `exp` keeps it.
					const { security = {} } = securityEnv();
					const ttl =
						security.tokenExpiresIn === undefined ? DEFAULT_TOKEN_TTL : security.tokenExpiresIn;
					const options: Params = { algorithm: ALGORITHM };
					if (ttl !== false && ttl !== null && !(load && 'exp' in load)) {
						options.expiresIn = ttl;
					}
					return jwt.sign(load, SECRET, options);
				} catch (e) {
					log.error(e);
					return undefined;
				}
			},
			async verify(token: string): Promise<Params | string | number | undefined> {
				const SECRET = readSecret();
				if (!SECRET) return undefined;
				try {
					// Pin the algorithm so a token can't choose how it is checked.
					return jwt.verify(token, SECRET, { algorithms: [ALGORITHM] });
				} catch {
					return undefined;
				}
			}
		};
	},
	useEncrypt = async (): Promise<Encrypt> => {
		return {
			async verify(suppliedPassword: string, storedPassword: string): Promise<boolean> {
				try {
					const [hashedPassword, salt] = storedPassword.split('.');
					if (!hashedPassword || !salt) return false;
					const expected = Buffer.from(hashedPassword, 'hex');
					const buf = (await scryptAsync(suppliedPassword, salt, 64)) as Buffer;
					// Constant-time comparison: timing must not reveal how much of the hash matched.
					return expected.length === buf.length && timingSafeEqual(buf, expected);
				} catch {
					return false;
				}
			},
			async hash(plain: string): Promise<string | undefined> {
				try {
					// 16-byte salt. Hashes made with the old 8-byte salt still verify, since the salt
					// is stored with the hash.
					const salt = randomBytes(16).toString('hex');
					const buf = (await scryptAsync(plain, salt, 64)) as Buffer;
					return `${buf.toString('hex')}.${salt}`;
				} catch {
					return undefined;
				}
			}
		};
	};

export { useToken, useEncrypt };
