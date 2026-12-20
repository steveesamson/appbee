import { expect, it, describe, beforeAll, afterAll, vi } from 'vitest';
import { clearMocks, base, mockModules } from '@testapp/index.js';
import { initQueue, toBullConnection } from './bull-queue.js';
import type { Configuration, StoreConfigMap } from '../types.js';
import loader from '../utils/loader.js';

let redisConnection = null;
let config: Configuration;
let storeMap: StoreConfigMap;
describe('bull-queue.js', () => {
	beforeAll(async () => {
		const { loadConfig } = loader(base);
		config = await loadConfig();
		storeMap = config.store;
		mockModules();
		redisConnection = storeMap['queue'];
	});
	afterAll(() => {
		clearMocks();
	});
	describe('initQueue', () => {
		it('should be defined', () => {
			expect(initQueue).toBeDefined();
			expect(initQueue).toBeTypeOf('function');
		});
		it('should expose useQueue and useWorker', async () => {
			const { useQueue, useWorker } = initQueue(redisConnection!);
			expect(useQueue).toBeDefined();
			expect(useQueue).toBeTypeOf('function');
			expect(useWorker).toBeDefined();
			expect(useWorker).toBeTypeOf('function');
		});
		it('should addJob and processJob', async () => {
			const { useQueue, useWorker } = initQueue(redisConnection!);
			const job = { id: 1, post: 'post' };
			const postQueue = useQueue('post');
			const onPost = useWorker('post');
			await postQueue.addJob(job);
			const processor = vi.fn();
			// vi.mocked(onPost.processJob).mockReturnValue({})
			onPost.processJob(processor);

			expect(processor).toHaveBeenCalled();
		});
		it('should addJob with tag and processJob', async () => {
			const { useQueue } = initQueue(redisConnection!);
			const job = { id: 1, post: 'post' };
			const postQueue = useQueue('post');
			const _job = await postQueue.addJob(job, 'myTag');
			expect(_job.name).toBe('myTag');
		});

		it('should error on addJob and processJob for wrong queue/worker', async () => {
			const { useQueue, useWorker } = initQueue(redisConnection!);

			const onPost = useWorker('post');
			await expect(async () => await onPost.addJob({})).rejects.toThrowError(
				'You cannot add jobs to a worker, create a queue via "useQueue"'
			);

			const postQueue = useQueue('post');
			expect(() => postQueue.processJob(vi.fn())).toThrowError(
				'You cannot process jobs on a non-worker, create a worker via "useWorker"'
			);
		});
	});
	describe('toBullConnection', () => {
		it('maps user to username', () => {
			expect(toBullConnection({ host: 'h', port: 1, user: 'u', password: 'p' })).toEqual({
				host: 'h',
				port: 1,
				username: 'u',
				password: 'p'
			});
		});
		it('splits a url into ioredis options', () => {
			expect(toBullConnection({ url: 'rediss://us%40r:p%3Ass@cache.example:6390/3' })).toEqual({
				host: 'cache.example',
				port: 6390,
				username: 'us@r',
				password: 'p:ss',
				db: 3,
				tls: {}
			});
			expect(toBullConnection({ url: 'redis://cache.example' })).toEqual({
				host: 'cache.example',
				port: 6379
			});
		});
	});
});
