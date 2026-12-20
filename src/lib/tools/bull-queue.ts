import type {
	Params,
	BeeQueueType,
	RedisStoreConfig,
	JobEvent,
	JobEventHandler
} from '$lib/types.js';
import { Job, Queue, Worker, QueueEvents, type ConnectionOptions } from 'bullmq';
import { onShutdown } from './shutdown.js';

import { log } from '$lib/tools/logger.js';

type RedisConnection = {
	connection: ConnectionOptions;
};

/**
 * Turns the bus config into BullMQ (ioredis) connection options. ioredis has no `url` or
 * `user` option, so a URL is split into its parts and `user` becomes `username`; otherwise
 * both were dropped and queues connected to localhost without credentials.
 */
export const toBullConnection = (config: RedisStoreConfig): ConnectionOptions => {
	const { url, host, port, user, password } = config;
	if (url) {
		const parsed = new URL(url);
		const db = Number(parsed.pathname.replace(/^\//, ''));
		return {
			host: parsed.hostname,
			port: parsed.port ? Number(parsed.port) : 6379,
			...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
			...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
			...(Number.isInteger(db) && parsed.pathname.length > 1 ? { db } : {}),
			...(parsed.protocol === 'rediss:' ? { tls: {} } : {})
		};
	}
	return {
		...(host ? { host } : {}),
		...(port ? { port } : {}),
		...(user ? { username: user } : {}),
		...(password ? { password } : {})
	};
};

class BullQueue implements BeeQueueType {
	queue: Queue | undefined = undefined;
	worker: Worker | undefined = undefined;
	queueEvents: QueueEvents | undefined = undefined;
	options: RedisConnection | undefined = undefined;
	// options: QueueOptions | undefined = undefined;
	queueName: string;
	kind: 'worker' | 'queue';
	isWorker: boolean = false;

	constructor(queueName: string, connection: RedisStoreConfig, isWorker: boolean = false) {
		// let options: BeeQConfig = { redis, getEvents: false, removeOnSuccess: true, isWorker: false, autoConnect: true };
		this.kind = isWorker ? 'worker' : 'queue';
		this.isWorker = isWorker;
		this.options = { connection: toBullConnection(connection) };
		this.queueName = queueName;
		// if (isWorker) {
		// 	// options = { ...options, isWorker: true };
		// 	this.kind = "worker";
		// 	this.worker = new Worker(queueName, options);
		// }
		// this.queue = new BeeQueue(queueName, options);

		if (!isWorker) {
			this.queue = new Queue(queueName, this.options);
			log.debug(`Created ${this.kind} for ${queueName}.`);
		}
		this.queueEvents = new QueueEvents(this.queueName, this.options);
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
		this.worker = new Worker(this.queueName, processor, this.options);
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
	(redis: RedisStoreConfig) =>
	(queueName: string): BeeQueueType => {
		const mapName = `${queueName}-worker`;
		if (map[mapName]) return map[mapName];
		const worker = new BullQueue(queueName, redis, true);
		map[mapName] = worker;
		return worker;
	};

const _useQueue =
	(redis: RedisStoreConfig) =>
	(queueName: string): BeeQueueType => {
		const mapName = `${queueName}-queue`;
		if (map[mapName]) return map[mapName];
		const queue = new BullQueue(queueName, redis);
		map[mapName] = queue;
		return queue;
	};

const initQueue = (redis: RedisStoreConfig) => {
	return {
		useQueue: _useQueue(redis),
		useWorker: _useWorker(redis)
	};
};

export { initQueue };
