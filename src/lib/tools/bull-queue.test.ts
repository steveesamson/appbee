import { expect, it, describe, beforeAll, afterAll, vi } from 'vitest';
import { clearMocks, mockModules } from '#testapp/index.js';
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
	describe('closing and events', () => {
		it('closes the worker, queue and event stream, and forgets them', async () => {
			const { Queue, QueueEvents } = await import('bullmq');
			const client = fakeClient();
			const { useQueue, useWorker } = initQueue(client);
			const queue = useQueue('closing');
			const worker = useWorker('closing');
			worker.processJob(vi.fn());
			const { Worker } = (await import('bullmq')) as unknown as {
				Worker: { last: { close: ReturnType<typeof vi.fn> } };
			};
			type Closable = { close: () => Promise<void> };
			await (worker as unknown as Closable).close();
			await (queue as unknown as Closable).close();
			expect(Worker.last.close).toHaveBeenCalledOnce();
			expect(vi.mocked(Queue.prototype.close)).toHaveBeenCalled();
			expect(vi.mocked(QueueEvents.prototype.close)).toHaveBeenCalledTimes(2);
			// A closed queue is not handed out again.
			expect(useQueue('closing')).not.toBe(queue);
			expect(useWorker('closing')).not.toBe(worker);
		});

		it('logs worker errors instead of letting them crash the process', async () => {
			const { setLogger } = await import('#lib/tools/logger.js');
			const error = vi.fn();
			setLogger({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error });
			try {
				initQueue(fakeClient()).useWorker('errors').processJob(vi.fn());
				const { Worker } = (await import('bullmq')) as unknown as {
					Worker: { last: { handlers: Record<string, (e: Error) => void> } };
				};
				Worker.last.handlers.error(new Error('connection lost'));
				expect(error).toHaveBeenCalledWith({ queue: 'errors', error: 'connection lost' });
			} finally {
				setLogger(console);
			}
		});

		it('passes job event listeners to the event stream', async () => {
			const { QueueEvents } = await import('bullmq');
			const handler = vi.fn();
			initQueue(fakeClient()).useQueue('events').on('completed', handler);
			expect(vi.mocked(QueueEvents.prototype.on)).toHaveBeenCalledWith('completed', handler);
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
