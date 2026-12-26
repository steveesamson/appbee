import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Params, StoreConfig, TenantConfig, TenantsConfig } from '../types.js';
import { appState } from './app-state.js';
import { openSource } from './data-source.js';
import { setLogLevel } from './logger.js';
import { clearTenantSecurity, useSecurity } from './security.js';
import { runShutdown } from './shutdown.js';
import { createTenantRegistry } from './tenants.js';

type FakePool = {
	config: StoreConfig;
	source: Params;
	close: ReturnType<typeof vi.fn>;
	inUse: boolean;
	usedAt: number;
};
const pools: FakePool[] = [];

vi.mock('./data-source.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('./data-source.js')>()),
	openSource: vi.fn(async (config: StoreConfig) => {
		const pool: FakePool = {
			config,
			source: { db: config.database, storeType: config.type },
			close: vi.fn(async () => {}),
			inUse: false,
			usedAt: 0
		};
		pools.push(pool);
		return {
			source: pool.source,
			close: pool.close,
			busy: () => pool.inUse,
			lastUsed: () => pool.usedAt
		};
	})
}));

const pg = (database: string): StoreConfig => ({ type: 'pg', database });
const tenant = (database: string, security?: Params): TenantConfig => ({
	store: pg(database),
	...(security ? { security } : {})
});
const deferred = <T>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((ok) => (resolve = ok));
	return { promise, resolve };
};
const SECOND = 1000;

describe('tenants.js', () => {
	const model = { Tenants: vi.fn() } as unknown as Models;
	const registry = (config: TenantsConfig, coreType: StoreConfig['type'] = 'pg') =>
		createTenantRegistry({ config, coreType, context: () => ({ model }) });

	beforeEach(() => {
		vi.useFakeTimers();
		setLogLevel('silent');
		pools.length = 0;
		vi.mocked(openSource).mockClear();
		clearTenantSecurity();
		appState({ env: { isMultitenant: true, securityConfig: { core: {} } } as never });
	});
	afterEach(async () => {
		await runShutdown();
		vi.useRealTimers();
		setLogLevel(undefined);
	});

	describe('identify', () => {
		const resolve = async (name: string) => tenant(name);

		it('is off unless config/tenants.ts has it', async () => {
			const { identifies, identify } = registry({ resolve });
			expect(identifies).toBe(false);
			expect(await identify('acme.example.com')).toBeUndefined();
		});
		it("gives the app's answer for the hostname, with the models", async () => {
			const answer = vi.fn(async ({ hostname }: { hostname: string }) => hostname.split('.')[0]);
			const { identifies, identify } = registry({ resolve, identify: answer });
			expect(identifies).toBe(true);
			expect(await identify('acme.example.com')).toBe('acme');
			expect(answer).toHaveBeenCalledExactlyOnceWith({ hostname: 'acme.example.com' }, { model });
		});
		it('tells a refusal from no answer', async () => {
			expect(await registry({ resolve, identify: () => false }).identify('x')).toBe(false);
			for (const none of [undefined, null, '']) {
				expect(await registry({ resolve, identify: () => none }).identify('x')).toBeUndefined();
			}
		});
		it('throws on an answer that is not a name', async () => {
			const { identify } = registry({ resolve, identify: (() => ({ name: 'acme' })) as never });
			await expect(identify('x')).rejects.toThrow(/must give a tenant's name/);
		});
		it('fails when it takes longer than 10 seconds', async () => {
			const { identify } = registry({ resolve, identify: () => new Promise<string>(() => {}) });
			const failed = expect(identify('x')).rejects.toThrow(/longer than 10 seconds/);
			await vi.advanceTimersByTimeAsync(10 * SECOND);
			await failed;
		});
		it('refuses a config whose identify is not a function', () => {
			expect(() => registry({ resolve, identify: 'acme' as never })).toThrow(/identify/);
		});
	});

	describe('opening', () => {
		it('opens a tenant on first use and keeps it', async () => {
			const resolve = vi.fn(async (name: string) => tenant(name));
			const { use } = registry({ resolve });
			const source = await use('acme');
			expect(source).toBe(pools[0].source);
			expect(await use('acme')).toBe(source);
			expect(resolve).toHaveBeenCalledTimes(1);
			expect(resolve).toHaveBeenCalledWith('acme', { model });
		});

		it('shares one lookup and one connection between simultaneous first uses', async () => {
			const resolve = vi.fn(async (name: string) => tenant(name));
			const { use } = registry({ resolve });
			const sources = await Promise.all(Array.from({ length: 20 }, () => use('acme')));
			expect(new Set(sources).size).toBe(1);
			expect(resolve).toHaveBeenCalledTimes(1);
			expect(pools).toHaveLength(1);
		});

		it('gives nothing for an unknown tenant, and finds it once it exists', async () => {
			const known = new Set<string>();
			const { use } = registry({ resolve: (name) => (known.has(name) ? tenant(name) : null) });
			expect(await use('acme')).toBeUndefined();
			known.add('acme');
			expect(await use('acme')).toBe(pools[0].source);
		});

		it('throws when the lookup fails, and does not remember the failure', async () => {
			const resolve = vi
				.fn<TenantsConfig['resolve']>()
				.mockRejectedValueOnce(new Error('registry down'))
				.mockResolvedValue(tenant('acme'));
			const { use } = registry({ resolve });
			await expect(use('acme')).rejects.toThrow("Tenant 'acme' could not be opened: registry down");
			expect(await use('acme')).toBe(pools[0].source);
		});

		it('gives up on a lookup that never answers', async () => {
			const { use } = registry({ resolve: () => new Promise(() => {}) });
			const failed = expect(use('acme')).rejects.toThrow('longer than 10 seconds');
			await vi.advanceTimersByTimeAsync(10 * SECOND);
			await failed;
		});

		it.each([
			['pg', 'mongodb'],
			['mongodb', 'pg'],
			['pg', 'redis']
		] as const)('with core on %s, refuses a tenant on %s', async (core, type) => {
			const { use } = registry({ resolve: () => ({ store: { type } }) }, core);
			await expect(use('acme')).rejects.toThrow('same kind as core');
			expect(pools).toHaveLength(0);
		});
	});

	describe('checking again', () => {
		it('looks a tenant up again after recheckEvery, keeping an unchanged connection', async () => {
			const resolve = vi.fn((name: string) => tenant(name));
			const { use } = registry({ resolve, recheckEvery: 5 });
			const source = await use('acme');
			await vi.advanceTimersByTimeAsync(4 * SECOND);
			await use('acme');
			expect(resolve).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(SECOND);
			expect(await use('acme')).toBe(source);
			expect(resolve).toHaveBeenCalledTimes(2);
			expect(pools).toHaveLength(1);
		});

		it('refuses a removed tenant, and closes its connection only once work on it has ended', async () => {
			let exists = true;
			const { use } = registry({ resolve: () => (exists ? tenant('acme') : undefined) });
			await use('acme');
			pools[0].inUse = true;
			exists = false;
			await vi.advanceTimersByTimeAsync(60 * SECOND);
			expect(await use('acme')).toBeUndefined();
			await vi.advanceTimersByTimeAsync(300 * SECOND);
			expect(pools[0].close).not.toHaveBeenCalled();
			// The work ends; another query within the quiet time would still find it open.
			pools[0].inUse = false;
			pools[0].usedAt = Date.now();
			await vi.advanceTimersByTimeAsync(25 * SECOND);
			expect(pools[0].close).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(10 * SECOND);
			expect(pools[0].close).toHaveBeenCalledTimes(1);
		});

		it('moves to a changed connection and leaves the old one open for running work', async () => {
			const store = pg('old');
			// The app hands back the same object each time, changed in place.
			const { use } = registry({ resolve: () => ({ store }) });
			await use('acme');
			store.database = 'new';
			await vi.advanceTimersByTimeAsync(60 * SECOND);
			expect((await use('acme'))?.db).toBe('new');
			expect(pools[0].close).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(40 * SECOND);
			expect(pools[0].close).toHaveBeenCalledTimes(1);
			expect(pools[1].close).not.toHaveBeenCalled();
		});

		it('keeps an open tenant when the lookup fails, and soon tries again', async () => {
			let down = false;
			const resolve = vi.fn(() => {
				if (down) throw new Error('registry down');
				return tenant('acme');
			});
			const { use } = registry({ resolve });
			const source = await use('acme');
			down = true;
			await vi.advanceTimersByTimeAsync(60 * SECOND);
			expect(await use('acme')).toBe(source);
			expect(await use('acme')).toBe(source);
			expect(resolve).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(5 * SECOND);
			await use('acme');
			expect(resolve).toHaveBeenCalledTimes(3);
		});
	});

	describe('refresh', () => {
		it('applies a change at once', async () => {
			let exists = true;
			const { use, refresh } = registry({ resolve: () => (exists ? tenant('acme') : null) });
			await use('acme');
			exists = false;
			await refresh('acme');
			expect(await use('acme')).toBeUndefined();
		});

		it('does not trust a lookup that began before it', async () => {
			const first = deferred<TenantConfig>();
			const resolve = vi
				.fn<TenantsConfig['resolve']>()
				.mockReturnValueOnce(first.promise)
				.mockResolvedValue(undefined);
			const { use, refresh } = registry({ resolve });
			const using = use('acme');
			const refreshing = refresh('acme');
			first.resolve(tenant('acme'));
			await refreshing;
			expect(await using).toBeUndefined();
			expect(pools).toHaveLength(0);
		});

		it('rejects when the lookup fails, and the next use tries again', async () => {
			let down = false;
			const resolve = vi.fn(() => {
				if (down) throw new Error('registry down');
				return tenant('acme');
			});
			const { use, refresh } = registry({ resolve });
			await use('acme');
			down = true;
			await expect(refresh('acme')).rejects.toThrow('registry down');
			await use('acme');
			expect(resolve).toHaveBeenCalledTimes(3);
		});

		it('reaches the other processes, which look up only tenants they have open', async () => {
			const listeners: ((data: Params) => void)[] = [];
			const bus = {
				on: (_: string, fn: (data: Params) => void) => listeners.push(fn),
				emit: (_: string, data: Params) => listeners.forEach((fn) => fn(data))
			};
			const known = new Set(['acme']);
			const make = () => {
				const resolve = vi.fn((name: string) => (known.has(name) ? tenant(name) : null));
				const made = registry({ resolve });
				made.connectBus(bus);
				return { ...made, resolve };
			};
			const [one, two, idle] = [make(), make(), make()];
			await Promise.all([one.use('acme'), two.use('acme')]);
			known.clear();
			await one.refresh('acme');
			await vi.advanceTimersByTimeAsync(0);
			expect(await two.use('acme')).toBeUndefined();
			expect(one.resolve).toHaveBeenCalledTimes(2);
			expect(idle.resolve).not.toHaveBeenCalled();
		});
	});

	describe('idleTimeout', () => {
		it('is off by default', async () => {
			const { use } = registry({ resolve: () => tenant('acme') });
			await use('acme');
			await vi.advanceTimersByTimeAsync(86_400 * SECOND);
			expect(pools[0].close).not.toHaveBeenCalled();
		});

		it('closes an unused connection, not a busy one, and opens it again on use', async () => {
			const { use } = registry({ resolve: (name) => tenant(name), idleTimeout: 120 });
			await use('acme');
			await use('globex');
			pools[1].inUse = true;
			await vi.advanceTimersByTimeAsync(119 * SECOND);
			expect(pools[0].close).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(6 * SECOND);
			expect(pools[0].close).toHaveBeenCalledTimes(1);
			expect(pools[1].close).not.toHaveBeenCalled();
			expect(await use('acme')).toBe(pools[2].source);
		});
	});

	describe('security', () => {
		it("gives the tenant's settings to useSecurity until the tenant is gone", async () => {
			let exists = true;
			const { use, refresh } = registry({
				resolve: () => (exists ? tenant('acme', { apiKey: 'k1' }) : null)
			});
			expect(() => useSecurity('acme')).toThrow('await useTenant first');
			await use('acme');
			expect(useSecurity('acme')).toEqual({ apiKey: 'k1' });
			exists = false;
			await refresh('acme');
			expect(() => useSecurity('acme')).toThrow('no settings');
		});

		it('refuses the token settings of core', async () => {
			const { use } = registry({ resolve: () => tenant('acme', { secret: 's' }) });
			await expect(use('acme')).rejects.toThrow('secret belong on core only');
			expect(pools).toHaveLength(0);
		});
	});

	describe('set-up and shutdown', () => {
		it('refuses a config it cannot work with', () => {
			expect(() => registry({} as TenantsConfig)).toThrow('defineTenants({ resolve })');
			expect(() => registry({ resolve: () => null }, 'redis')).toThrow('SQL or MongoDB `core`');
			expect(() => registry({ resolve: () => null, recheckEvery: -1 })).toThrow('recheckEvery');
			expect(() => registry({ resolve: () => null, idleTimeout: NaN })).toThrow('idleTimeout');
		});

		it('lists tenants with list()', async () => {
			const { list } = registry({ resolve: () => null, list: async () => ['acme'] });
			expect(await list()).toEqual(['acme']);
			await expect(registry({ resolve: () => null }).list()).rejects.toThrow('no list()');
		});

		it('closes every connection, and opens none for a lookup still running', async () => {
			const late = deferred<TenantConfig>();
			const { use } = registry({
				resolve: (name) => (name === 'late' ? late.promise : tenant(name))
			});
			await use('acme');
			const using = expect(use('late')).rejects.toThrow('shutting down');
			await runShutdown();
			late.resolve(tenant('late'));
			await using;
			expect(pools).toHaveLength(1);
			expect(pools[0].close).toHaveBeenCalledTimes(1);
			await expect(use('acme')).rejects.toThrow('shutting down');
		});
	});
});
