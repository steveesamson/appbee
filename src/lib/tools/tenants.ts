import isEqual from 'lodash/isEqual.js';
import type { Params, Source, StoreConfig, TenantContext, TenantsConfig } from '../types.js';
import { errorMessage } from '../utils/handle-error.js';
import { openSource, shareMongoClients, SQLs, type OpenSource } from './data-source.js';
import { assertTenantSecurity, setTenantSecurity } from './security.js';
import { onShutdown } from './shutdown.js';

import { log } from '$lib/tools/logger.js';

/** Seconds a tenant is used before it is looked up again, unless `recheckEvery` says otherwise. */
const DEFAULT_RECHECK = 60;
/** A lookup that takes longer than this fails, so a stuck registry can't hold requests forever. */
const TIMEOUT_MS = 10_000;
/** After a failed re-check the open connection stays in use this long before the next try. */
const RETRY_MS = 5_000;
/** A replaced or removed tenant's connection closes once it has been unused for this long. */
const DRAIN_MS = 30_000;
const MAX_SWEEP_MS = 5_000;

/** The Redis channel `refreshTenant` tells the other processes on. */
const REFRESH_CHANNEL = 'appbee:tenants:refresh';

type Tenant = {
	config: StoreConfig;
	pool: OpenSource;
	checkedAt: number;
	/** The last time the connection was handed out. */
	usedAt: number;
};

/** The parts of the bus the registry needs. */
type RefreshBus = {
	on: (event: string, fn: (data: Params) => void) => unknown;
	emit: (event: string, data: Params) => void;
};

type TenantRegistryOptions = {
	config: TenantsConfig;
	/** `core`'s type. Models are built for its kind, so every tenant must be of the same kind. */
	coreType: StoreConfig['type'];
	context: () => TenantContext;
};

const isSql = (type?: string) => !!type && SQLs.includes(type);

const seconds = (name: string, value: unknown, fallback: number): number => {
	if (value === undefined) return fallback * 1000;
	if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
		throw new Error(`config/tenants.ts: ${name} must be a number of seconds, 0 or more.`);
	}
	return value * 1000;
};

const withTimeout = async <T>(work: Promise<T>, ms: number, message: string): Promise<T> => {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(message)), ms);
	});
	try {
		return await Promise.race([work, timeout]);
	} finally {
		clearTimeout(timer);
	}
};

/**
 * Finds tenants through the app's `resolve` when they are first used, and keeps their
 * connections. One lookup serves every request that waits for the same tenant.
 */
export const createTenantRegistry = ({ config, coreType, context }: TenantRegistryOptions) => {
	if (typeof config?.resolve !== 'function') {
		throw new Error('config/tenants.ts must export defineTenants({ resolve }).');
	}
	if (config.identify !== undefined && typeof config.identify !== 'function') {
		throw new Error('config/tenants.ts: identify must be a function.');
	}
	if (coreType !== 'mongodb' && !isSql(coreType)) {
		throw new Error(
			'config/tenants.ts needs a SQL or MongoDB `core` in config/store.ts: it decides the kind of every tenant.'
		);
	}
	const recheckMs = seconds('recheckEvery', config.recheckEvery, DEFAULT_RECHECK);
	const idleMs = seconds('idleTimeout', config.idleTimeout, 0);

	const tenants = new Map<string, Tenant>();
	/** Tenants on one MongoDB server share a client; SQL pools are tied to their database. */
	const connectMongo = shareMongoClients();
	/** Connections no longer handed out, waiting for the work that still uses them. */
	const retired = new Set<{ name: string; pool: OpenSource; usedAt: number }>();
	const lookups = new Map<string, Promise<Source | undefined>>();
	/** Counts refreshes, so a lookup that began before one is not trusted after it. */
	const refreshes = new Map<string, number>();
	const id = `${process.pid}:${Math.random().toString(36).slice(2)}`;
	let bus: RefreshBus | undefined;
	let closed = false;
	let sweeper: NodeJS.Timeout | undefined;

	const closePool = async (name: string, pool: OpenSource) => {
		try {
			await pool.close();
			log.debug(`tenants: closed the connection of '${name}'`);
		} catch (e) {
			log.error(`tenants: closing the connection of '${name}' failed:`, errorMessage(e));
		}
	};

	const unusedFor = (pool: OpenSource, usedAt: number) =>
		pool.busy() ? 0 : Date.now() - Math.max(usedAt, pool.lastUsed());

	const sweep = () => {
		for (const entry of retired) {
			if (unusedFor(entry.pool, entry.usedAt) >= DRAIN_MS) {
				retired.delete(entry);
				void closePool(entry.name, entry.pool);
			}
		}
		if (idleMs) {
			for (const [name, { pool, usedAt }] of tenants) {
				// One being looked up is about to be used.
				if (!lookups.has(name) && unusedFor(pool, usedAt) >= idleMs) {
					tenants.delete(name);
					void closePool(name, pool);
				}
			}
		}
		if (!retired.size && !(idleMs && tenants.size)) {
			clearInterval(sweeper);
			sweeper = undefined;
		}
	};

	const startSweeping = () => {
		if (sweeper || closed) return;
		sweeper = setInterval(sweep, Math.min(idleMs || MAX_SWEEP_MS, MAX_SWEEP_MS));
		sweeper.unref?.();
	};

	const retire = (name: string, { pool, usedAt }: Tenant) => {
		retired.add({ name, pool, usedAt });
		startSweeping();
	};

	const checkKind = (name: string, store: StoreConfig | undefined) => {
		if (!store || typeof store !== 'object') {
			throw new Error(`resolve('${name}') must give { store }, the tenant's connection.`);
		}
		if (store.type !== coreType && !(isSql(store.type) && isSql(coreType))) {
			throw new Error(
				`tenant '${name}' is on ${store.type}, but core is on ${coreType}; every tenant must be the same kind as core.`
			);
		}
	};

	const lookUp = async (name: string): Promise<Source | undefined> => {
		for (;;) {
			const refreshed = refreshes.get(name);
			const found = await withTimeout(
				Promise.resolve(config.resolve(name, context())),
				TIMEOUT_MS,
				`resolve('${name}') took longer than ${TIMEOUT_MS / 1000} seconds.`
			);
			if (closed) throw new Error('the app is shutting down.');
			if (refreshes.get(name) !== refreshed) continue;

			const current = tenants.get(name);
			if (!found) {
				if (current) {
					tenants.delete(name);
					retire(name, current);
					log.info(`tenants: '${name}' is no longer available`);
				}
				setTenantSecurity(name, undefined);
				return undefined;
			}

			checkKind(name, found.store);
			if (found.security !== undefined) {
				assertTenantSecurity(name, found.security, `resolve('${name}') security`);
			}

			const now = Date.now();
			if (current && isEqual(current.config, found.store)) {
				current.checkedAt = current.usedAt = now;
				setTenantSecurity(name, found.security);
				return current.pool.source;
			}

			const pool = await openSource(found.store, connectMongo);
			// Shut down or refreshed while the connection opened: it may be out of date.
			if (closed || refreshes.get(name) !== refreshed) {
				await closePool(name, pool);
				if (closed) throw new Error('the app is shutting down.');
				continue;
			}
			// The idle sweep skips tenants being looked up, so `current` is still the open one.
			if (current) retire(name, current);
			tenants.set(name, {
				// A copy, so an object the app changes and returns again is still seen as changed.
				config: { ...found.store },
				pool,
				checkedAt: now,
				usedAt: Date.now()
			});
			setTenantSecurity(name, found.security);
			if (idleMs) startSweeping();
			return pool.source;
		}
	};

	const sharedLookUp = (name: string) => {
		let lookup = lookups.get(name);
		if (!lookup) {
			lookup = lookUp(name).finally(() => {
				lookups.delete(name);
				refreshes.delete(name);
			});
			lookups.set(name, lookup);
		}
		return lookup;
	};

	/**
	 * The tenant's connection, or undefined when `resolve` doesn't know it. Throws when the
	 * lookup or the connection fails, unless the tenant is already open: it then stays in use.
	 */
	const use = async (name: string): Promise<Source | undefined> => {
		if (closed) throw new Error('tenants: the app is shutting down.');
		if (typeof name !== 'string' || !name) return undefined;
		const open = tenants.get(name);
		if (open && Date.now() - open.checkedAt < recheckMs) {
			open.usedAt = Date.now();
			return open.pool.source;
		}
		try {
			return await sharedLookUp(name);
		} catch (e) {
			const current = tenants.get(name);
			if (!current || closed) {
				throw new Error(`Tenant '${name}' could not be opened: ${errorMessage(e)}`, { cause: e });
			}
			log.error(`tenants: checking '${name}' again failed, keeping it open:`, errorMessage(e));
			current.usedAt = Date.now();
			current.checkedAt = Date.now() - recheckMs + Math.min(RETRY_MS, recheckMs);
			return current.pool.source;
		}
	};

	/** Looks the tenant up again now if it is open here, or being opened. */
	const refreshHere = async (name: string): Promise<void> => {
		if (lookups.has(name)) {
			refreshes.set(name, (refreshes.get(name) ?? 0) + 1);
		} else if (!tenants.has(name)) {
			return;
		}
		// Should this lookup fail, the next use tries again instead of waiting for the interval.
		const open = tenants.get(name);
		if (open) open.checkedAt = -Infinity;
		await sharedLookUp(name);
	};

	/** Looks the tenant up again in every process. Rejects when this process's lookup fails. */
	const refresh = async (name: string): Promise<void> => {
		bus?.emit(REFRESH_CHANNEL, { tenant: name, from: id });
		await refreshHere(name);
	};

	/** Shares refreshes with the app's other processes. */
	const connectBus = (shared: RefreshBus) => {
		bus = shared;
		shared.on(REFRESH_CHANNEL, ({ tenant, from }) => {
			if (closed || from === id) return;
			refreshHere(tenant).catch((e: unknown) =>
				log.error(`tenants: refreshing '${tenant}' failed:`, errorMessage(e))
			);
		});
	};

	/**
	 * The tenant `identify` names for a hostname, false when it refuses the request, or undefined
	 * when it leaves the tenant to the token. Throws when it fails.
	 */
	const identify = async (hostname: string): Promise<string | false | undefined> => {
		if (!config.identify) return undefined;
		const named: unknown = await withTimeout(
			Promise.resolve(config.identify({ hostname }, context())),
			TIMEOUT_MS,
			`identify took longer than ${TIMEOUT_MS / 1000} seconds for '${hostname}'.`
		);
		if (named === false) return false;
		if (named === undefined || named === null || named === '') return undefined;
		if (typeof named !== 'string') {
			throw new Error("identify must give a tenant's name, false or nothing.");
		}
		return named;
	};

	const list = async (): Promise<string[]> => {
		if (typeof config.list !== 'function') {
			throw new Error('listTenants: config/tenants.ts has no list().');
		}
		return config.list(context());
	};

	const close = async () => {
		closed = true;
		clearInterval(sweeper);
		const open = [...[...tenants].map(([name, { pool }]) => ({ name, pool })), ...retired];
		tenants.clear();
		retired.clear();
		await Promise.all(open.map(({ name, pool }) => closePool(name, pool)));
	};
	onShutdown('tenants', close);

	return { use, refresh, connectBus, list, identify, identifies: !!config.identify };
};

export type TenantRegistry = ReturnType<typeof createTenantRegistry>;
