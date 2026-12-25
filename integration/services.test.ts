import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import { Queue } from 'bullmq';
import knex from 'knex';
import { MongoClient } from 'mongodb';
import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application, Params, Service } from '$lib/types.js';
import type { Run } from './service-app/jobs/record.js';
import { redisEnabled, storeNames } from './stores.js';

/** Services on real databases and a real Redis: a server, and one or two workers. */
const base = join(import.meta.dirname, 'service-app');
const SECRET = 'integration-secret-of-32-characters!';
const REDIS_URL = 'redis://:appbee@127.0.0.1:56379';
const EVERY_SECOND = '* * * * * *';
const NEW_YEAR = '0 0 1 1 *';

const newProcess = async () => {
	vi.resetModules();
	const [server, worker, services, logger] = await Promise.all([
		import('$lib/rest/server.js'),
		import('$lib/worker/worker.js'),
		import('$lib/services/index.js'),
		import('$lib/tools/logger.js')
	]);
	logger.setLogLevel('silent');
	return { ...server, ...worker, ...services };
};

/** The table the docs tell SQL apps to create. */
const createTable = async (store: string, dir: string) => {
	if (store === 'mongodb') {
		const client = await MongoClient.connect('mongodb://127.0.0.1:57017');
		await client.db('it_services').dropDatabase();
		return client.close();
	}
	const db = knex(
		store === 'sqlite'
			? {
					client: 'sqlite3',
					connection: { filename: join(dir, 'services.db') },
					useNullAsDefault: true
				}
			: store === 'pg'
				? { client: 'pg', connection: 'postgres://appbee:appbee@127.0.0.1:55432/appbee' }
				: { client: 'mysql2', connection: 'mysql://appbee:appbee@127.0.0.1:53306/appbee' }
	);
	await db.schema.dropTableIfExists('services');
	await db.schema.createTable('services', (t) => {
		t.increments('id');
		t.string('name').notNullable();
		t.string('jobName').notNullable();
		t.string('cronExpression').notNullable();
		t.string('timeZone', 64).notNullable();
		t.text('params').notNullable();
		t.text('explanation').notNullable();
		t.string('tenant').notNullable();
		t.string('status', 16).notNullable();
		t.text('error').notNullable();
		t.string('createdAt', 32).notNullable();
		t.string('createdBy').notNullable();
	});
	await db.destroy();
};

const cases = redisEnabled
	? [
			...storeNames.map((store) => ({ store, tenants: true })),
			...storeNames.slice(0, 1).map((store) => ({ store, tenants: false }))
		]
	: [];

describe.skipIf(cases.length > 0)('services', () => {
	it.skip('needs redis and a database in APPBEE_IT_STORES', () => {});
});

describe.each(cases)('services on $store, multi-tenant: $tenants', ({ store, tenants }) => {
	type Process = Awaited<ReturnType<typeof newProcess>>;
	let dir: string;
	let server: Process;
	let worker: Process;
	let app: Application;
	let url: string;
	let redis: RedisClientType;
	let runsQueue: Queue;

	const runs = () => ((globalThis as unknown as { serviceRuns: Run[] }).serviceRuns ??= []);
	const runsOf = (tag: string) => runs().filter(({ params }) => params.tag === tag);
	const token = (tenant: string) => jwt.sign({ id: 7, ...(tenants ? { tenant } : {}) }, SECRET);
	const call = async (method: string, path: string, data?: Params, tenant = 'acme') => {
		const res = await fetch(`${url}/services${path}`, {
			method,
			headers: {
				authorization: `Bearer ${token(tenant)}`,
				'content-type': 'application/json'
			},
			...(data ? { body: JSON.stringify({ data }) } : {})
		});
		const body = (await res.json()) as Params;
		return { status: res.status, error: body.error, data: body.data as Service };
	};
	const create = async (tag: string, values: Params = {}) => {
		const { data, error } = await call('POST', '', {
			name: tag,
			jobName: 'record',
			cronExpression: EVERY_SECOND,
			params: { tag },
			...values
		});
		expect(error).toBeUndefined();
		return data.id as string;
	};
	const becomes = (id: string, status: string) =>
		vi.waitFor(async () => expect((await call('GET', `/${id}`)).data.status).toBe(status), {
			timeout: 10_000,
			interval: 50
		});
	const runsAgain = async (tag: string) => {
		const before = runsOf(tag).length;
		await vi.waitFor(() => expect(runsOf(tag).length).toBeGreaterThan(before), 5000);
	};
	const staysQuiet = async (tag: string) => {
		const before = runsOf(tag).length;
		await sleep(1500);
		expect(runsOf(tag)).toHaveLength(before);
	};
	const scheduled = async () => (await runsQueue.getJobSchedulers(0, -1)).map(({ key }) => key);

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'appbee-services-'));
		vi.stubEnv('APPBEE_IT_SERVICES', store);
		vi.stubEnv('APPBEE_IT_SERVICES_DIR', dir);
		vi.stubEnv('APPBEE_IT_SERVICES_TENANTS', `${tenants}`);
		await createTable(store, dir);
		redis = createClient({ url: REDIS_URL });
		await redis.connect();
		const name = `appbee-services-services-${store}-${tenants ? 'multi' : 'single'}-runs`;
		runsQueue = new Queue(name, { connection: redis.duplicate() });
		await runsQueue.obliterate({ force: true });

		server = await newProcess();
		app = await server.createRestServer(base, { port: 0 });
		url = `http://127.0.0.1:${(app.server!.address() as AddressInfo).port}`;
		worker = await newProcess();
		await worker.createWorker(base, () => {});
	});
	beforeEach(() => {
		runs().length = 0;
	});
	afterAll(async () => {
		await server?.closeRestServer(app);
		await worker?.closeWorker();
		await runsQueue?.close();
		await redis?.close();
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	});

	it('creates a stopped service, and ignores what only appbee may set', async () => {
		const { status, data } = await call('POST', '', {
			name: 'Report',
			jobName: 'record',
			cronExpression: NEW_YEAR,
			timeZone: 'Africa/Lagos',
			params: { deep: { list: [1, 'two'] } },
			status: 'running',
			tenant: 'globex',
			createdBy: 'someone else'
		});
		expect(status).toBe(201);
		expect(data).toMatchObject({
			name: 'Report',
			timeZone: 'Africa/Lagos',
			params: { deep: { list: [1, 'two'] } },
			explanation: '',
			status: 'stopped',
			error: '',
			tenant: tenants ? 'acme' : '',
			createdBy: '7'
		});
		expect(Date.parse(data.createdAt)).toBeGreaterThan(Date.now() - 60_000);
		expect((await call('GET', `/${data.id}`)).data).toEqual(data);
		await call('DELETE', `/${data.id}`);
	});

	it.each([
		[{ cronExpression: 'every day' }, 'data.cronExpression: Invalid cron expression'],
		[{ timeZone: 'Lagos' }, 'data.timeZone: Unknown time zone'],
		[{ name: '' }, 'data.name: A value is required']
	])('refuses %j', async (values, error) => {
		const input = { name: 'x', jobName: 'record', cronExpression: NEW_YEAR, ...values };
		expect(await call('POST', '', input)).toMatchObject({ status: 400, error });
	});

	it('runs a started service on time with its params and a source, until it is stopped', async () => {
		const id = await create('basic');
		await staysQuiet('basic');

		expect((await call('POST', `/${id}/start`)).status).toBe(200);
		await becomes(id, 'running');
		await runsAgain('basic');
		await runsAgain('basic');
		const [{ params, req }] = runsOf('basic');
		expect(params).toEqual({ tag: 'basic' });
		expect(req?.source?.db).toBeDefined();
		expect(req?.context).toEqual(tenants ? { tenant: 'acme' } : {});

		expect((await call('POST', `/${id}/stop`)).status).toBe(200);
		await becomes(id, 'stopped');
		await staysQuiet('basic');
		expect(await scheduled()).not.toContain(`${id}`);
		await call('DELETE', `/${id}`);
	});

	it('refuses to start a disabled service until it is enabled', async () => {
		const id = await create('disabled');
		await call('POST', `/${id}/start`);
		await becomes(id, 'running');
		await runsAgain('disabled');

		expect((await call('POST', `/${id}/disable`)).data.status).toBe('disabled');
		await staysQuiet('disabled');
		expect(await call('POST', `/${id}/start`)).toMatchObject({
			status: 409,
			error: 'The service is disabled.'
		});
		expect((await call('POST', `/${id}/stop`)).status).toBe(409);
		expect((await call('POST', `/${id}/enable`)).data.status).toBe('stopped');
		await staysQuiet('disabled');
		await call('POST', `/${id}/start`);
		await becomes(id, 'running');
		await runsAgain('disabled');
		await call('DELETE', `/${id}`);
	});

	it('stops a service whose job does not exist, and says why', async () => {
		const id = await create('missing', { jobName: 'toString' });
		await call('POST', `/${id}/start`);
		await becomes(id, 'stopped');
		expect((await call('GET', `/${id}`)).data.error).toBe("There is no job named 'toString'.");

		await call('PUT', `/${id}`, { jobName: 'record' });
		await call('POST', `/${id}/start`);
		await becomes(id, 'running');
		expect((await call('GET', `/${id}`)).data.error).toBe('');
		await call('DELETE', `/${id}`);
	});

	it('uses changed params on the next run, and a changed schedule at once', async () => {
		const id = await create('edited');
		await call('POST', `/${id}/start`);
		await runsAgain('edited');
		const { data } = await call('PUT', `/${id}`, { params: { tag: 'edited', version: 2 } });
		expect(data).toMatchObject({ name: 'edited', status: 'running', params: { version: 2 } });
		await vi.waitFor(() => expect(runsOf('edited').at(-1)?.params.version).toBe(2), 5000);

		await call('PUT', `/${id}`, { cronExpression: NEW_YEAR });
		await vi.waitFor(async () => {
			expect((await runsQueue.getJobScheduler(`${id}`))?.pattern).toBe(NEW_YEAR);
		}, 5000);
		await staysQuiet('edited');
		await call('DELETE', `/${id}`);
	});

	it('takes a deleted service off the schedule', async () => {
		const id = await create('deleted');
		await call('POST', `/${id}/start`);
		await runsAgain('deleted');
		expect((await call('DELETE', `/${id}`)).status).toBe(200);
		await vi.waitFor(async () => expect(await scheduled()).not.toContain(`${id}`), 5000);
		await staysQuiet('deleted');
		expect((await call('POST', `/${id}/start`)).status).toBe(404);
	});

	it('keeps running a service whose job fails', async () => {
		const id = await create('failing', { params: { tag: 'failing', fail: true } });
		await call('POST', `/${id}/start`);
		await runsAgain('failing');
		await runsAgain('failing');
		await becomes(id, 'running');
		await call('DELETE', `/${id}`);
	});

	it('ends in the state asked for last when requests come together', async () => {
		const id = await create('raced');
		for (let i = 0; i < 5; i++) {
			await Promise.all(['start', 'stop', 'start', 'stop'].map((a) => call('POST', `/${id}/${a}`)));
			expect((await call('POST', `/${id}/disable`)).status).toBe(200);
			await vi.waitFor(async () => expect(await scheduled()).not.toContain(`${id}`), 5000);
			expect((await call('GET', `/${id}`)).data.status).toBe('disabled');
			await call('POST', `/${id}/enable`);
		}
		await staysQuiet('raced');
		await call('DELETE', `/${id}`);
	});

	it('runs each time once with two workers, and carries on when workers restart', async () => {
		const second = await newProcess();
		await second.createWorker(base, () => {});
		const id = await create('shared');
		try {
			await call('POST', `/${id}/start`);
			await runsAgain('shared');
			const [before, from] = [runsOf('shared').length, Date.now()];
			await sleep(4000);
			const seconds = (Date.now() - from) / 1000;
			const count = runsOf('shared').length - before;
			expect(count).toBeGreaterThanOrEqual(3);
			expect(count).toBeLessThanOrEqual(Math.ceil(seconds) + 1);

			await worker.closeWorker();
			await runsAgain('shared');
		} finally {
			await second.closeWorker();
		}
		await staysQuiet('shared');
		// Deleted while no worker runs: the next one finds out.
		const orphan = await create('orphan');
		await call('POST', `/${orphan}/start`);
		expect((await call('GET', `/${orphan}`)).data.status).toBe('starting');

		worker = await newProcess();
		await worker.createWorker(base, () => {});
		await runsAgain('shared');
		await runsAgain('orphan');
		await call('DELETE', `/${id}`);
		await call('DELETE', `/${orphan}`);
	});

	it('is managed from code, in the server or the worker, and over the socket', async () => {
		const own = worker.useServices(tenants ? 'acme' : undefined);
		const { data } = await own.create(
			{ name: 'code', jobName: 'record', cronExpression: EVERY_SECOND, params: { tag: 'code' } },
			'provisioning'
		);
		expect(data).toMatchObject({ createdBy: 'provisioning', status: 'stopped' });
		await own.start(data!.id);
		await runsAgain('code');
		expect((await own.find({ query: { name: 'code' } })).recordCount).toBe(1);
		expect((await own.find({ query: { id: `${data!.id}` } })).data).toMatchObject({ name: 'code' });

		const socket = connect(url, { auth: { token: token('acme') }, transports: ['websocket'] });
		try {
			const reply = await socket
				.timeout(5000)
				.emitWithAck('post', { path: `/services/${data!.id}/disable`, body: {} });
			expect(reply).toMatchObject({ status: 200, data: { status: 'disabled' } });
		} finally {
			socket.disconnect();
		}
		expect((await own.remove(data!.id)).error).toBeUndefined();
	});

	it.runIf(tenants)("keeps a tenant's services from every other tenant", async () => {
		const id = await create('private', { cronExpression: NEW_YEAR });
		expect(() => server.useServices()).toThrow('must name the tenant');
		const asGlobex = (method: string, path: string, data?: Params) =>
			call(method, path, data, 'globex');
		expect((await asGlobex('GET', '')).data).toEqual([]);
		expect((await asGlobex('GET', '?tenant=acme')).data).toEqual([]);
		expect((await asGlobex('GET', `/${id}`)).data).toBeUndefined();
		for (const [method, path, data] of [
			['PUT', '', { name: 'taken' }],
			['DELETE', ''],
			['POST', '/start'],
			['POST', '/stop'],
			['POST', '/disable'],
			['POST', '/enable']
		] as [string, string, Params?][]) {
			expect((await asGlobex(method, `/${id}${path}`, data)).status).toBe(404);
		}
		expect((await call('GET', `/${id}`)).data).toMatchObject({
			name: 'private',
			status: 'stopped'
		});
		await call('DELETE', `/${id}`);
	});

	it('answers 404 for an id that cannot be one', async () => {
		expect((await call('POST', '/nope/start')).status).toBe(404);
		expect((await call('DELETE', '/nope')).status).toBe(404);
	});
});
