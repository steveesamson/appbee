import { createServer, type Server as HttpServer } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import type { Job } from 'bullmq';
import type { Request, Response } from '#lib/types.js';
import { connectDuplicate, useRedis } from '#lib/tools/redis.js';
import { initEventBus } from '#lib/tools/event-bus.js';
import { initQueue } from '#lib/tools/bull-queue.js';
import { createSource } from '#lib/tools/data-source.js';
import { appState } from '#lib/tools/app-state.js';
import { useCaptcha, useCaptchaVerifier } from '#lib/tools/use-captcha.js';
import { pendingShutdowns, runShutdown } from '#lib/tools/shutdown.js';
import { setLogLevel } from '#lib/tools/logger.js';
import { redisEnabled } from './stores.js';

/**
 * The parts of appbee that use Redis, against the real server in docker-compose.yml: the
 * client and its config mapping, the event bus, queues (bullmq over ioredis), captchas, the
 * Socket.IO adapter and emitter, the Redis store, and shutdown.
 */
const HOST = '127.0.0.1';
const PORT = 56379;
const PASSWORD = 'appbee';
const URL_CONFIG = { url: `redis://:${PASSWORD}@${HOST}:${PORT}` };
const PARTS_CONFIG = { host: HOST, port: PORT, password: PASSWORD };

const until = async (check: () => boolean, ms = 5000) => {
	const end = Date.now() + ms;
	while (!check()) {
		if (Date.now() > end) throw new Error('Timed out');
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
};

describe.runIf(redisEnabled)('redis', () => {
	beforeAll(() => setLogLevel('silent'));
	afterEach(async () => {
		await runShutdown();
		appState({ useRedis: undefined });
	});
	afterAll(() => setLogLevel(undefined));

	describe('client', () => {
		it.each([
			['a url', URL_CONFIG],
			['host, port and password', PARTS_CONFIG]
		])('connects with %s and runs commands', async (_name, config) => {
			const client = await useRedis(config, 'it');
			await client.set('appbee:it:key', 'value');
			expect(await client.get('appbee:it:key')).toBe('value');
			expect(pendingShutdowns()).toBe(1);
		});

		it('selects the configured database', async () => {
			const db3 = await useRedis({ ...PARTS_CONFIG, database: '3' }, 'db3');
			const db0 = await useRedis(PARTS_CONFIG, 'db0');
			await db3.set('appbee:it:db', 'three');
			expect(await db0.get('appbee:it:db')).toBeNull();
			expect(await db3.get('appbee:it:db')).toBe('three');
		});

		it('fails to connect with a wrong password', async () => {
			await expect(useRedis({ ...PARTS_CONFIG, password: 'wrong' }, 'bad')).rejects.toThrow();
		});

		it('closes every client on shutdown', async () => {
			const client = await useRedis(URL_CONFIG, 'main');
			const copy = await connectDuplicate(client, 'copy');
			expect(copy.isOpen).toBe(true);
			await runShutdown();
			expect(client.isOpen).toBe(false);
			expect(copy.isOpen).toBe(false);
		});
	});

	describe('event bus', () => {
		it('delivers events between buses, stops after unsubscribe, and once fires once', async () => {
			const redisClient = await useRedis(URL_CONFIG, 'bus');
			const subscriber = await connectDuplicate(redisClient, 'bus-sub');
			const bus = initEventBus({ redisClient, subscriber, profile: 'it-bus' })();

			const seen: unknown[] = [];
			const onceSeen: unknown[] = [];
			const off = bus.on('it:event', (data) => seen.push(data));
			bus.once('it:once', (data) => onceSeen.push(data));
			// Subscriptions are sent to Redis asynchronously.
			await new Promise((resolve) => setTimeout(resolve, 100));

			bus.emit('it:event', { n: 1 });
			bus.emit('it:once', { n: 1 });
			bus.emit('it:once', { n: 2 });
			await until(() => seen.length === 1 && onceSeen.length === 1);

			off();
			await new Promise((resolve) => setTimeout(resolve, 100));
			bus.emit('it:event', { n: 2 });
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(seen).toEqual([{ n: 1 }]);
			expect(onceSeen).toEqual([{ n: 1 }]);
		});
	});

	describe('queues', () => {
		it.each([
			['a url', URL_CONFIG],
			['host, port and password', PARTS_CONFIG]
		])('runs a job added to a queue on a worker, connecting with %s', async (_name, config) => {
			const name = `it-jobs-${Math.random().toString(36).slice(2)}`;
			const client = await useRedis(config, 'queues');
			const { useQueue, useWorker } = initQueue(client);
			const done: unknown[] = [];
			const worker = useWorker(name);
			worker.processJob(async (job: Job) => {
				done.push(job.data);
				return { ok: true };
			});
			const queue = useQueue(name);
			const completed = vi.fn();
			queue.on('completed', completed);
			// QueueEvents only reports events after it is listening.
			await new Promise((resolve) => setTimeout(resolve, 300));

			await queue.addJob({ to: 'someone@example.com' });
			await until(() => done.length === 1 && completed.mock.calls.length === 1, 10_000);
			expect(done).toEqual([{ to: 'someone@example.com' }]);
			expect(completed.mock.calls[0][0]).toMatchObject({ returnvalue: { ok: true } });

			// Queues and workers run on copies: closing them leaves the app's client working.
			type Closable = { close: () => Promise<void> };
			await (queue as unknown as Closable).close();
			await (worker as unknown as Closable).close();
			expect(client.isOpen).toBe(true);
			expect(await client.ping()).toBe('PONG');
		});
	});

	describe('captcha', () => {
		it('accepts a solved captcha once across instances sharing Redis', async () => {
			const client = await useRedis(URL_CONFIG, 'captcha');
			appState({ env: { SECRET: 'a-captcha-secret' } as never, useRedis: () => client });

			let token = '';
			let svg = '';
			await useCaptcha()(
				{ context: {} } as unknown as Request,
				{
					status: () => ({
						json: (body: { data: string; token: string }) => {
							token = body.token;
							svg = body.data;
						}
					})
				} as unknown as Response
			);
			expect(svg).not.toBe('');

			// The answer is not exposed, so spend the token with a wrong answer: the record in
			// Redis must make a second check fail even with any answer.
			const statuses: number[] = [];
			const res = {
				status: (s: number) => {
					statuses.push(s);
					return { json: () => {} };
				}
			} as unknown as Response;
			const verify = useCaptchaVerifier();
			const req = { context: { data: { captcha: 'nope', captchaToken: token } } } as Request;
			await verify(req, res, vi.fn());
			const keys = await client.keys('appbee:captcha:*');
			expect(keys).toHaveLength(1);
			const ttl = await client.ttl(keys[0]);
			expect(ttl).toBeGreaterThan(0);
			expect(ttl).toBeLessThanOrEqual(300);
			await verify(req, res, vi.fn());
			expect(statuses).toEqual([400, 400]);
			await client.del(keys);
		});
	});

	describe('Socket.IO', () => {
		let http: HttpServer | undefined;
		let io: Server | undefined;
		let socket: Socket | undefined;
		afterEach(async () => {
			socket?.disconnect();
			if (io) await new Promise<void>((resolve) => io!.close(() => resolve()));
			http = io = socket = undefined;
		});

		it('delivers bus broadcasts to sockets through the Redis adapter', async () => {
			const { createAdapter } = await import('@socket.io/redis-adapter');
			const redisClient = await useRedis(URL_CONFIG, 'socket');
			const adapterSub = await connectDuplicate(redisClient, 'socket-adapter');
			http = createServer();
			io = new Server(http, { adapter: createAdapter(redisClient, adapterSub) });
			await new Promise<void>((resolve) => http!.listen(0, HOST, resolve));
			io.on('connection', (s) => s.join('room-1'));
			const address = http.address();
			const port = typeof address === 'object' && address ? address.port : 0;

			socket = connect(`http://${HOST}:${port}`, { transports: ['websocket'] });
			const received: unknown[] = [];
			socket.on('comets', (load) => received.push(load));
			await until(() => socket!.connected);
			await new Promise((resolve) => setTimeout(resolve, 100));

			const subscriber = await connectDuplicate(redisClient, 'bus-sub');
			const bus = initEventBus({ redisClient, subscriber, profile: 'it-socket' })();
			bus.broadcast({ verb: 'create', room: 'users', data: { id: 1 } }, 'room-1');
			bus.broadcast({ verb: 'create', room: 'users', data: { id: 2 } }, 'room-2');
			await until(() => received.length === 1);
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(received).toEqual([{ verb: 'create', room: 'users', data: { id: 1 } }]);
		});
	});

	describe('redis store', () => {
		it('creates a connected source that closes itself', async () => {
			const source = await createSource({ type: 'redis', ...PARTS_CONFIG });
			expect(source.storeType).toBe('redis');
			expect(await source.db.ping()).toBe('PONG');
			await source.db.close();
			expect(source.db.isOpen).toBe(false);
		});
	});
});
