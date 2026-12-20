import { expect, describe, it, beforeAll, afterAll, vi } from 'vitest';
import { useRedis, closedOverRedis, connectDuplicate, toRedisOptions } from './redis.js';
import { runShutdown } from './shutdown.js';
import { clearMocks, base, mockModules } from '@testapp/index.js';
import type { Configuration, RedisStoreConfig, StoreConfigMap } from '../types.js';
import loader from '../utils/loader.js';

let config: Configuration;
let storeMap: StoreConfigMap;
describe('redis.js', () => {
	beforeAll(async () => {
		mockModules();
		const { loadConfig } = loader(base);
		config = await loadConfig();
		storeMap = config.store;
	});
	afterAll(() => {
		clearMocks();
	});

	describe('useRedis', () => {
		it('expects it to be defined', () => {
			expect(useRedis).toBeDefined();
		});

		it('should return a valid redis connenction', async () => {
			const config = storeMap['queue'] as RedisStoreConfig;
			const client = await useRedis(config);
			expect(client).toBeTruthy();
		});
	});
	describe('closedOverRedis', () => {
		it('expects it to be defined', () => {
			expect(closedOverRedis).toBeDefined();
		});

		it('should return a valid redis connenction', async () => {
			const config = storeMap['queue'] as RedisStoreConfig;
			const _useRedis = closedOverRedis(await useRedis(config));
			const client = _useRedis();
			expect(client).toBeTruthy();
		});
	});
	describe('toRedisOptions', () => {
		it('puts host and port under socket and maps user and database', () => {
			expect(
				toRedisOptions({
					host: 'redis.local',
					port: 6380,
					user: 'app',
					password: 'pw',
					database: '2'
				})
			).toEqual({
				socket: { host: 'redis.local', port: 6380 },
				username: 'app',
				password: 'pw',
				database: 2
			});
		});
		it('prefers a connection string, or the bus url', () => {
			expect(toRedisOptions({ connectionString: 'redis://a:1', host: 'ignored' })).toEqual({
				url: 'redis://a:1'
			});
			expect(toRedisOptions({ url: 'redis://b:2' })).toEqual({ url: 'redis://b:2' });
		});
		it('ignores a non-numeric database', () => {
			expect(toRedisOptions({ database: 'messages' }).database).toBeUndefined();
		});
	});

	describe('connectDuplicate', () => {
		it('returns a connected copy (a bare duplicate is not connected)', async () => {
			const client = await useRedis(storeMap['queue'] as RedisStoreConfig);
			expect(client.duplicate().isOpen).toBe(false);
			await expect(client.duplicate().publish('x', 'y')).rejects.toThrow(/closed/);
			const copy = await connectDuplicate(client);
			expect(copy.isOpen).toBe(true);
			await expect(copy.publish('x', 'y')).resolves.toBe(0);
		});
	});

	describe('error handling', () => {
		it('listens for client errors so they cannot crash the process', async () => {
			const { createClient } = await import('redis');
			await useRedis({ host: 'h' });
			const client = vi.mocked(createClient).mock.results.at(-1)!.value;
			expect(vi.mocked(createClient)).toHaveBeenLastCalledWith({ socket: { host: 'h' } });
			expect(client.on).toHaveBeenCalledWith('error', expect.any(Function));
		});
	});
	describe('shutdown', () => {
		it('quits clients and their connected copies on shutdown', async () => {
			await runShutdown();
			const client = await useRedis(storeMap['queue'] as RedisStoreConfig);
			const copy = await connectDuplicate(client, 'test-copy');
			expect(client.isOpen).toBe(true);
			expect(copy.isOpen).toBe(true);
			await runShutdown();
			expect(client.isOpen).toBe(false);
			expect(copy.isOpen).toBe(false);
		});
	});
});
