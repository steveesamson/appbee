import type { Params, BeeQueueType, JobEvent, JobEventHandler } from '#lib/types.js';
import { Job, Queue, Worker, QueueEvents } from 'bullmq';
import type { RedisClientType } from 'redis';
import { onShutdown } from './shutdown.js';

import { log } from '#lib/tools/logger.js';

/**
 * Queues run on node-redis, the client appbee uses everywhere else, through bullmq's node-redis
 * support, so ioredis is not needed. Each queue, worker and event stream gets its own copy of the
 * app's client: bullmq connects it, takes extra blocking connections from it, and closes it when
 * the queue closes, which must not close the client the bus and the rest of the app share.
 */
const ownConnection = (client: RedisClientType) => ({ connection: client.duplicate() });

class BullQueue implements BeeQueueType {
	queue: Queue | undefined = undefined;
	worker: Worker | undefined = undefined;
	queueEvents: QueueEvents | undefined = undefined;
	client: RedisClientType;
	queueName: string;
	kind: 'worker' | 'queue';
	isWorker: boolean = false;

	constructor(queueName: string, client: RedisClientType, isWorker: boolean = false) {
		// let options: BeeQConfig = { redis, getEvents: false, removeOnSuccess: true, isWorker: false, autoConnect: true };
		this.kind = isWorker ? 'worker' : 'queue';
		this.isWorker = isWorker;
		this.client = client;
		this.queueName = queueName;
		// if (isWorker) {
		// 	// options = { ...options, isWorker: true };
		// 	this.kind = "worker";
		// 	this.worker = new Worker(queueName, options);
		// }
		// this.queue = new BeeQueue(queueName, options);

		if (!isWorker) {
			this.queue = new Queue(queueName, ownConnection(client));
			log.debug(`Created ${this.kind} for ${queueName}.`);
		}
		this.queueEvents = new QueueEvents(this.queueName, ownConnection(client));
		onShutdown(`${this.kind} ${queueName}`, () => this.close());
	}

	/** Closes the worker (letting running jobs finish), the queue and its event stream. */
	async close() {
		await this.worker?.close();
		await this.queue?.close();
		await this.queueEvents?.close();
		delete map[`${this.queueName}-${this.kind}`];
	}

	async addJob<T = Params>(jobSpec: T, tag?: string) {
		if (this.isWorker || !this.queue) {
			throw new Error('You cannot add jobs to a worker, create a queue via "useQueue"');
		}
		const jobTag = tag || this.queueName;
		return this.queue.add(jobTag, jobSpec, {
			removeOnComplete: { count: 0 },
			removeOnFail: { count: 5000 }
		});
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- job data is untyped unless the caller says otherwise
	processJob<T = any>(
		processor: (job: Job<T>, token?: unknown, signal?: AbortSignal) => Promise<void | unknown>
	) {
		if (!this.isWorker) {
			throw new Error('You cannot process jobs on a non-worker, create a worker via "useWorker"');
		}
		this.worker = new Worker(this.queueName, processor, ownConnection(this.client));
		this.worker.on('error', (err: Error) => {
			log.error({ queue: this.queueName, error: err.message });
		});
	}

	on(event: JobEvent, handler: JobEventHandler) {
		if (this.queueEvents) {
			this.queueEvents.on(event, handler);
		}
	}
}
const map: Params = {};

const _useWorker =
	(client: RedisClientType) =>
	(queueName: string): BeeQueueType => {
		const mapName = `${queueName}-worker`;
		if (map[mapName]) return map[mapName];
		const worker = new BullQueue(queueName, client, true);
		map[mapName] = worker;
		return worker;
	};

const _useQueue =
	(client: RedisClientType) =>
	(queueName: string): BeeQueueType => {
		const mapName = `${queueName}-queue`;
		if (map[mapName]) return map[mapName];
		const queue = new BullQueue(queueName, client);
		map[mapName] = queue;
		return queue;
	};

const initQueue = (client: RedisClientType) => {
	return {
		useQueue: _useQueue(client),
		useWorker: _useWorker(client)
	};
};

export { initQueue };
