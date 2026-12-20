import { expect, it, describe, beforeAll, afterAll, vi } from 'vitest';
import { clearMocks, mockModules } from '@testapp/index.js';
import type { RedisClientType } from 'redis';
import { initQueue } from './bull-queue.js';

/** A stand-in for the app's node-redis client; each duplicate() is a new, distinct object. */
const fakeClient = () => {
	let copies = 0;
	return {
		duplicate: vi.fn(() => ({ copy: ++copies }))
	} as unknown as RedisClientType & { duplicate: ReturnType<typeof vi.fn> };
};

let redisConnection: ReturnType<typeof fakeClient>;
describe('bull-queue.js', () => {
	beforeAll(async () => {
		mockModules();
		redisConnection = fakeClient();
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
			const { useQueue, useWorker } = initQueue(redisConnection);
			expect(useQueue).toBeDefined();
			expect(useQueue).toBeTypeOf('function');
			expect(useWorker).toBeDefined();
			expect(useWorker).toBeTypeOf('function');
		});
		it('should addJob and processJob', async () => {
			const { useQueue, useWorker } = initQueue(redisConnection);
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
			const { useQueue } = initQueue(redisConnection);
			const job = { id: 1, post: 'post' };
			const postQueue = useQueue('post');
			const _job = await postQueue.addJob(job, 'myTag');
			expect(_job.name).toBe('myTag');
		});

		it('should error on addJob and processJob for wrong queue/worker', async () => {
			const { useQueue, useWorker } = initQueue(redisConnection);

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
	describe('connections', () => {
		it('gives the queue and its event stream their own copy of the app client', async () => {
			const { Queue, QueueEvents } = await import('bullmq');
			const client = fakeClient();
			initQueue(client).useQueue('connections');
			// bullmq's classes are mocked with vi.fn(); read the options each was constructed with.
			const connectionOf = (ctor: unknown) =>
				(
					vi.mocked(ctor as () => void).mock.calls.at(-1) as unknown as [
						string,
						{ connection: unknown }
					]
				)[1].connection;
			const queueConnection = connectionOf(Queue);
			const eventsConnection = connectionOf(QueueEvents);
			expect(client.duplicate).toHaveBeenCalledTimes(2);
			expect(queueConnection).not.toBe(client);
			expect(eventsConnection).not.toBe(client);
			expect(queueConnection).not.toBe(eventsConnection);
		});

		it('gives a worker its own copy when it starts processing', () => {
			const client = fakeClient();
			const worker = initQueue(client).useWorker('connections');
			expect(client.duplicate).toHaveBeenCalledTimes(1); // its event stream
			worker.processJob(vi.fn());
			expect(client.duplicate).toHaveBeenCalledTimes(2);
		});
	});
});
