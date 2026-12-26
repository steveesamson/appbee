import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import knex, { type Knex } from 'knex';
import { MongoClient, ObjectId } from 'mongodb';
import { io as connect } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Application, AppModel, Params } from '$lib/types.js';
import { openSource, shareMongoClients } from '$lib/tools/data-source.js';
import { redisEnabled, storeNames } from './stores.js';

/**
 * A multi-tenant app that finds its tenants through config/tenants.ts, on real databases: a tenant
 * added while the server and the worker run is served without a restart, and one suspended in one
 * process is refused in the other.
 */
const base = join(import.meta.dirname, 'tenant-app');
const SECRET = 'integration-secret-of-32-characters!';
const kinds = { sqlite: 'sqlite3', pg: 'pg', mongodb: 'mongodb' } as const;
const selected = redisEnabled
	? (Object.keys(kinds) as (keyof typeof kinds)[]).filter((name) => storeNames.includes(name))
	: [];

/** appbee keeps an app's state in its modules, so a fresh copy of them stands for a process. */
const newProcess = async () => {
	vi.resetModules();
	const [server, worker, configurer, state, security, logger] = await Promise.all([
		import('$lib/rest/server.js'),
		import('$lib/worker/worker.js'),
		import('$lib/utils/configurer.js'),
		import('$lib/tools/app-state.js'),
		import('$lib/tools/security.js'),
		import('$lib/tools/logger.js')
	]);
	logger.setLogLevel('silent');
	return { ...server, ...worker, ...configurer, ...state, useEncrypt: security.useEncrypt };
};

type Admin = {
	/** Creates a tenant's database and its tables. */
	create: (name: string) => Promise<void>;
	register: (row: Params) => Promise<void>;
	set: (name: string, values: Params) => Promise<void>;
	insertNote: (tenant: string, title: string) => Promise<void>;
	close: () => Promise<void>;
};

const sqlAdmin = async (kind: 'sqlite3' | 'pg', dir: string): Promise<Admin> => {
	const server = kind === 'pg' ? knex({ client: 'pg', connection: pgUrl('appbee') }) : undefined;
	const open = (name: string) =>
		kind === 'pg'
			? knex({ client: 'pg', connection: pgUrl(`it_tenants_${name}`) })
			: knex({
					client: 'sqlite3',
					connection: { filename: join(dir, `it_tenants_${name}.db`) },
					useNullAsDefault: true
				});
	const dbs: Record<string, Knex> = {};
	const create = async (name: string) => {
		if (server) {
			await server.raw('drop database if exists ?? with (force)', [`it_tenants_${name}`]);
			await server.raw('create database ??', [`it_tenants_${name}`]);
		}
		dbs[name] = open(name);
		await dbs[name].schema.createTable(name === 'core' ? 'tenants' : 'notes', (t) => {
			t.increments('id');
			if (name === 'core') {
				t.string('name');
				t.boolean('active');
				t.string('apiKey');
				t.string('plan');
			} else {
				t.string('title');
			}
		});
	};
	return {
		create,
		register: async (row) => void (await dbs.core('tenants').insert(row)),
		set: async (name, values) => void (await dbs.core('tenants').where({ name }).update(values)),
		insertNote: async (tenant, title) => void (await dbs[tenant]('notes').insert({ title })),
		close: async () => {
			await Promise.all(Object.values(dbs).map((db) => db.destroy()));
			await server?.destroy();
		}
	};
};
const pgUrl = (database: string) => `postgres://appbee:appbee@127.0.0.1:55432/${database}`;

const mongoAdmin = async (): Promise<Admin> => {
	const client = await MongoClient.connect('mongodb://127.0.0.1:57017');
	const db = (name: string) => client.db(`it_tenants_${name}`);
	return {
		create: async (name) => void (await db(name).dropDatabase()),
		register: async (row) =>
			void (await db('core')
				.collection('tenants')
				.insertOne({ ...row })),
		set: async (name, values) =>
			void (await db('core').collection('tenants').updateOne({ name }, { $set: values })),
		insertNote: async (tenant, title) =>
			void (await db(tenant).collection('notes').insertOne({ title })),
		close: () => client.close()
	};
};

describe.skipIf(selected.length > 0)('tenants', () => {
	it.skip('needs redis and one of sqlite, pg or mongodb in APPBEE_IT_STORES', () => {});
});

describe.each(selected)('tenants found while running, on %s', (name) => {
	let dir: string;
	let admin: Admin;
	let server: Awaited<ReturnType<typeof newProcess>>;
	let worker: Awaited<ReturnType<typeof newProcess>>;
	let app: Application;
	let url: string;

	const token = (tenant: string) => jwt.sign({ id: 1, tenant }, SECRET);
	const get = async (path: string, tenant: string) => {
		const res = await fetch(`${url}${path}`, {
			headers: { authorization: `Bearer ${token(tenant)}` }
		});
		return { status: res.status, body: (await res.json()) as Params };
	};
	const titles = (body: Params) => (body.data as Params[]).map((note) => note.title);

	type Process = typeof server;
	const notes = (process: Process, source: unknown) => {
		const { model } = process === worker ? process.workerState() : process.appState();
		return (model as unknown as { Notes: (aware: Params) => AppModel }).Notes({ source });
	};

	const provision = async (tenant: string) => {
		await admin.create(tenant);
		await admin.insertNote(tenant, `${tenant} note`);
		// Encrypted in the worker, as a provisioning job would; the server decrypts it in resolve.
		const { encrypt } = await worker.useEncrypt();
		const apiKey = await encrypt(`${tenant}-key`);
		await admin.register({ name: tenant, active: true, apiKey, plan: 'free' });
	};

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'appbee-tenants-'));
		vi.stubEnv('APPBEE_IT_TENANTS', kinds[name]);
		vi.stubEnv('APPBEE_IT_TENANTS_DIR', dir);
		const kind = kinds[name];
		admin = kind === 'mongodb' ? await mongoAdmin() : await sqlAdmin(kind, dir);
		await admin.create('core');
		await admin.create('fixed');
		await admin.insertNote('fixed', 'fixed note');

		server = await newProcess();
		app = await server.createRestServer(base, { port: 0 });
		url = `http://127.0.0.1:${(app.server!.address() as AddressInfo).port}`;
		worker = await newProcess();
		await worker.createWorker(base, () => {});
	});
	afterAll(async () => {
		await server?.closeRestServer(app);
		await worker?.closeWorker();
		await admin?.close();
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	});

	it('serves a tenant provisioned after start-up, over HTTP, the socket and in the worker', async () => {
		expect(await get('/notes', 'acme')).toEqual({
			status: 403,
			body: { error: 'Unknown tenant.' }
		});
		await provision('acme');

		const { status, body } = await get('/notes', 'acme');
		expect(status).toBe(200);
		expect(titles(body)).toEqual(['acme note']);
		expect((await get('/notes/settings', 'acme')).body.data).toEqual({
			apiKey: 'acme-key',
			plan: 'free'
		});

		const socket = connect(url, { auth: { token: token('acme') }, transports: ['websocket'] });
		try {
			const reply = await socket.timeout(5000).emitWithAck('get', { path: '/notes' });
			expect(titles(reply)).toEqual(['acme note']);
		} finally {
			socket.disconnect();
		}

		const source = await worker.useTenant('acme');
		const found = await notes(worker, source).find({ query: {} });
		expect(titles(found)).toEqual(['acme note']);
	});

	it('serves many first requests at once, each tenant from its own database', async () => {
		await provision('globex');
		const requests = Array.from({ length: 30 }, (_, i) => (i % 2 ? 'globex' : 'acme'));
		const replies = await Promise.all(requests.map((tenant) => get('/notes', tenant)));
		replies.forEach(({ body }, i) => expect(titles(body)).toEqual([`${requests[i]} note`]));
		expect((await worker.listTenants()).sort()).toEqual(['acme', 'globex']);
	});

	it('refuses a tenant suspended in the worker on the server too, without ending work on it', async () => {
		const running = await server.useTenant('acme');
		await admin.set('acme', { active: false });
		// Nothing tells the server yet, and its next look-up is an hour away.
		expect((await get('/notes', 'acme')).status).toBe(200);

		await worker.refreshTenant('acme');
		await vi.waitFor(async () => expect((await get('/notes', 'acme')).status).toBe(403), 5000);
		expect(await worker.useTenant('acme')).toBeUndefined();
		expect((await get('/notes', 'globex')).status).toBe(200);

		expect(titles(await notes(server, running).find({ query: {} }))).toEqual(['acme note']);

		await admin.set('acme', { active: true });
		expect((await get('/notes', 'acme')).status).toBe(200);
	});

	it('gives a tenant in config/store.ts and one found while running through useTenant', async () => {
		for (const process of [server, worker]) {
			const fixed = await process.useTenant('fixed');
			expect(fixed).toBe(process.useSource('fixed'));
			expect(titles(await notes(process, fixed).find({ query: {} }))).toEqual(['fixed note']);

			const acme = await process.useTenant('acme');
			expect(titles(await notes(process, acme).find({ query: {} }))).toEqual(['acme note']);
			// Open, and still not given: useSource is for config/store.ts only.
			expect(process.useSource('acme')).toBeUndefined();
			expect(await process.useTenant('nobody')).toBeUndefined();
		}
		expect(titles((await get('/notes', 'fixed')).body)).toEqual(['fixed note']);
	});

	it.each(['fixed', 'acme'])(
		"runs a job on %s's data and tells only its sockets",
		async (tenant) => {
			const queueName = `it-summaries-${name}-${tenant}`;
			const open = (as: string) =>
				connect(url, { auth: { token: token(as) }, transports: ['websocket'], forceNew: true });
			const [own, other] = [open(tenant), open('globex')];
			const [received, leaked]: [Params[], Params[]] = [[], []];
			own.on('comets', (comet) => received.push(comet));
			other.on('comets', (comet) => leaked.push(comet));
			try {
				// A reply shows that the socket is connected; it joins its rooms at the same time.
				await Promise.all(
					[own, other].map((socket) => socket.timeout(5000).emitWithAck('get', { path: '/notes' }))
				);

				const { useWorker, useBus } = worker.workerState();
				useWorker(queueName).processJob(async (job) => {
					const { tenant, id } = job.data as { tenant: string; id: string };
					const source = await worker.useTenant(tenant);
					if (!source) return;
					const { data, error } = await notes(worker, source).update({
						query: { id: name === 'mongodb' ? new ObjectId(id) : id },
						data: { title: `${tenant} summary` }
					});
					if (error) throw new Error(error);
					useBus().broadcast({ verb: 'update', room: 'notes', data }, `tenant:${tenant}`);
				});

				const [note] = (await get('/notes', tenant)).body.data as Params[];
				await server.appState().useQueue!(queueName).addJob({ tenant, id: note.id });
				await vi.waitFor(() => expect(received).toHaveLength(1), 10_000);
				expect(received[0]).toMatchObject({ verb: 'update', data: { title: `${tenant} summary` } });
				expect(titles((await get('/notes', tenant)).body)).toEqual([`${tenant} summary`]);
				expect(leaked).toEqual([]);
			} finally {
				own.disconnect();
				other.disconnect();
			}
		}
	);

	describe('named by the hostname', () => {
		type As = { tenant?: string; forwardedHost?: string };

		/** fetch can't set Host, so this is a plain request. */
		const on = (host: string, path: string, { tenant, forwardedHost }: As = {}) =>
			new Promise<{ status?: number; body: Params }>((resolve, reject) => {
				const headers = {
					host,
					...(tenant ? { authorization: `Bearer ${token(tenant)}` } : {}),
					...(forwardedHost ? { 'x-forwarded-host': forwardedHost } : {})
				};
				request(`${url}${path}`, { headers }, async (res) => {
					let text = '';
					for await (const chunk of res) text += chunk;
					resolve({ status: res.statusCode, body: JSON.parse(text) as Params });
				})
					.on('error', reject)
					.end();
			});
		const socketOn = (host: string, tenant?: string) =>
			connect(url, {
				auth: tenant ? { token: token(tenant) } : {},
				extraHeaders: { host },
				transports: ['websocket'],
				forceNew: true
			});

		/** What a tenant's own token reads. */
		let acme: string[];
		let globex: string[];
		beforeAll(async () => {
			acme = titles((await get('/notes', 'acme')).body);
			globex = titles((await get('/notes', 'globex')).body);
			expect(acme).not.toEqual(globex);
		});

		it("reads that tenant's database without a token", async () => {
			expect(titles((await on('acme.shop.test', '/notes')).body)).toEqual(acme);
			expect(titles((await on('GLOBEX.shop.test:8080', '/notes')).body)).toEqual(globex);
		});

		it('does not sign anyone in', async () => {
			const anonymous = await on('acme.shop.test', '/notes/mine');
			expect(anonymous).toEqual({ status: 401, body: { error: 'Please sign in.' } });
			const signedIn = await on('acme.shop.test', '/notes/mine', { tenant: 'acme' });
			expect(signedIn.body.data).toMatchObject({ user: { id: 1 }, tenant: 'acme' });
		});

		it("refuses another tenant's token, an unknown tenant and a refused host", async () => {
			expect(await on('acme.shop.test', '/notes', { tenant: 'globex' })).toEqual({
				status: 403,
				body: { error: 'This token is for another tenant.' }
			});
			const unknown = { status: 403, body: { error: 'Unknown tenant.' } };
			expect(await on('nobody.shop.test', '/notes')).toEqual(unknown);
			expect(await on('closed.test', '/notes', { tenant: 'acme' })).toEqual(unknown);
		});

		it('ignores X-Forwarded-Host from a client that trustProxy does not name', async () => {
			const { body } = await on('acme.shop.test', '/notes', { forwardedHost: 'globex.shop.test' });
			expect(titles(body)).toEqual(acme);
		});

		it('works the same over the socket, from its handshake', async () => {
			const visitor = socketOn('acme.shop.test');
			const stranger = socketOn('acme.shop.test', 'globex');
			try {
				const ask = (socket: typeof visitor, message: Params) =>
					socket.timeout(5000).emitWithAck('get', message);
				expect(titles(await ask(visitor, { path: '/notes' }))).toEqual(acme);
				expect((await ask(visitor, { path: '/notes/mine' })).status).toBe(401);
				// What the message claims is dropped.
				const forged = { path: '/notes', hostname: 'globex.shop.test', currentUser: { id: 1 } };
				expect(titles(await ask(visitor, forged))).toEqual(acme);
				expect((await ask(stranger, { path: '/notes' })).status).toBe(403);
			} finally {
				visitor.disconnect();
				stranger.disconnect();
			}
		});

		it("sends a tenant's changes only to its own signed-in sockets on its own host", async () => {
			const member = socketOn('acme.shop.test', 'acme');
			const visitor = socketOn('acme.shop.test');
			const elsewhere = socketOn('globex.shop.test', 'acme');
			const refused = socketOn('closed.test', 'acme');
			const sockets = { member, visitor, elsewhere, refused };
			const heard: string[] = [];
			try {
				await Promise.all(
					Object.entries(sockets).map(async ([who, socket]) => {
						socket.on('comets', () => heard.push(who));
						await socket.timeout(5000).emitWithAck('get', { path: '/notes' });
					})
				);
				const { env } = server.appState();
				await vi.waitFor(async () => {
					const joined = await env.IO.in('tenant:acme').fetchSockets();
					expect(joined.map(({ id }: { id: string }) => id)).toEqual([member.id]);
				}, 5000);
				server
					.appState()
					.useBus()
					.broadcast({ verb: 'create', room: 'notes', data: {} }, 'tenant:acme');
				await vi.waitFor(() => expect(heard).toContain('member'), 5000);
				await new Promise((done) => setTimeout(done, 200));
				expect(heard).toEqual(['member']);
			} finally {
				Object.values(sockets).forEach((socket) => socket.disconnect());
			}
		});
	});

	it('uses fields the app added to its Tenants model, and keeps the key out of other reads', async () => {
		expect(await get('/notes/pro', 'acme')).toEqual({
			status: 403,
			body: { error: 'This needs the pro plan.' }
		});
		await admin.set('acme', { plan: 'pro' });
		await worker.refreshTenant('acme');
		await vi.waitFor(async () => expect((await get('/notes/pro', 'acme')).status).toBe(200), 5000);

		const { Tenants } = server.appState().model as unknown as {
			Tenants: (aware: Params) => AppModel;
		};
		const { data } = await Tenants({}).find({ query: { name: 'acme' } });
		expect(data).toMatchObject({ name: 'acme', plan: 'pro' });
		expect(data).not.toHaveProperty('apiKey');
	});

	it("answers 503 when a tenant's stored secret can't be decrypted", async () => {
		await admin.create('broken');
		await admin.register({ name: 'broken', active: true, apiKey: 'plain-text', plan: 'free' });
		expect((await get('/notes', 'broken')).status).toBe(503);

		const { encrypt } = await worker.useEncrypt();
		await admin.set('broken', { apiKey: await encrypt('mended') });
		expect((await get('/notes/settings', 'broken')).body.data).toMatchObject({ apiKey: 'mended' });
		await admin.set('broken', { active: false });
		await worker.refreshTenant('broken');
	});

	it('visits every listed tenant in a loop, skipping one suspended meanwhile', async () => {
		const names = await worker.listTenants();
		await admin.set('globex', { active: false });
		await worker.refreshTenant('globex');
		const visited: string[] = [];
		for (const tenant of names) {
			const source = await worker.useTenant(tenant);
			if (!source) continue;
			visited.push(...titles(await notes(worker, source).find({ query: {} })));
		}
		expect(names.sort()).toEqual(['acme', 'globex']);
		expect(visited).toEqual(['acme summary']);
	});
});

/** Closing a connection while the app runs relies on knowing that nothing uses it. */
describe('a connection in use', () => {
	it.runIf(storeNames.includes('mongodb'))('is shared by tenants on one mongodb', async () => {
		const connectMongo = shareMongoClients();
		const store = (database: string) => ({
			type: 'mongodb' as const,
			connectionString: 'mongodb://127.0.0.1:57017',
			database
		});
		const [acme, globex] = await Promise.all([
			openSource(store('it_tenants_shared_a'), connectMongo),
			openSource(store('it_tenants_shared_g'), connectMongo)
		]);
		expect(acme.source.db.client).toBe(globex.source.db.client);
		await acme.source.db.collection('notes').insertOne({ title: 'acme' });
		expect(await globex.source.db.collection('notes').countDocuments()).toBe(0);
		await acme.source.db.dropDatabase();

		await acme.close();
		expect(await globex.source.db.collection('notes').countDocuments()).toBe(0);
		await globex.close();
		// Everything released: the next tenant gets a client of its own that works.
		const next = await openSource(store('it_tenants_shared_a'), connectMongo);
		expect(next.source.db.client).not.toBe(acme.source.db.client);
		expect(await next.source.db.collection('notes').countDocuments()).toBe(0);
		await next.close();
	});

	it.runIf(storeNames.includes('pg'))(
		'is busy during a query and a transaction, on pg',
		async () => {
			const { source, busy, lastUsed, close } = await openSource({
				type: 'pg',
				connectionString: pgUrl('appbee')
			});
			expect([busy(), lastUsed()]).toEqual([false, 0]);
			const query = source.db.raw('select pg_sleep(0.3)').then(() => {});
			await vi.waitFor(() => expect(busy()).toBe(true));
			await query;
			expect(busy()).toBe(false);
			expect(lastUsed()).toBeGreaterThan(0);

			const trx = await source.db.transaction();
			const before = lastUsed();
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(busy()).toBe(true); // between two statements
			await trx.raw('select 1');
			expect(lastUsed()).toBeGreaterThan(before);
			await trx.commit();
			await vi.waitFor(() => expect(busy()).toBe(false));
			await close();
		}
	);

	it.runIf(storeNames.includes('mongodb'))('is busy during a query, on mongodb', async () => {
		const { source, busy, lastUsed, close } = await openSource({
			type: 'mongodb',
			connectionString: 'mongodb://127.0.0.1:57017',
			database: 'it_tenants_busy'
		});
		const things = source.db.collection('things');
		await things.insertOne({ a: 1 });
		await vi.waitFor(() => expect(busy()).toBe(false));
		const before = lastUsed();
		expect(before).toBeGreaterThan(0);
		await new Promise((resolve) => setTimeout(resolve, 20));
		const slow = things.find({ $where: 'sleep(300) || true' }).toArray();
		await vi.waitFor(() => expect(busy()).toBe(true));
		await slow;
		expect(busy()).toBe(false);
		expect(lastUsed()).toBeGreaterThan(before);
		await source.db.dropDatabase();
		await close();
	});
});

/** What the docs say under "A login for each tenant" and "Where the connection settings come from". */
describe("a tenant's own login", () => {
	it.runIf(storeNames.includes('pg'))('reaches its database, on pg', async () => {
		const admin = knex({ client: 'pg', connection: pgUrl('appbee') });
		const store = {
			type: 'pg' as const,
			host: '127.0.0.1',
			port: 55432,
			user: 'it_login',
			password: 'first',
			database: 'it_tenants_login'
		};
		const opened: Awaited<ReturnType<typeof openSource>>[] = [];
		const whoAmI = async (config: typeof store & { connectionString?: string }) => {
			const open = await openSource(config);
			opened.push(open);
			const { rows } = await open.source.db.raw(
				'select current_user as "user", current_database() as "database"'
			);
			return rows[0];
		};
		try {
			await admin.raw('drop database if exists it_tenants_login with (force)');
			await admin.raw('drop role if exists it_login');
			await admin.raw("create role it_login login password 'first'");
			await admin.raw('create database it_tenants_login owner it_login');
			expect(await whoAmI(store)).toEqual({ user: 'it_login', database: 'it_tenants_login' });

			await admin.raw("alter role it_login password 'second'");
			await expect(whoAmI(store)).rejects.toThrow('password authentication failed');
			expect((await whoAmI({ ...store, password: 'second' })).user).toBe('it_login');

			// A connection string comes before every other setting, the database included.
			expect(await whoAmI({ ...store, connectionString: pgUrl('appbee') })).toEqual({
				user: 'appbee',
				database: 'appbee'
			});
		} finally {
			await Promise.all(opened.map(({ close }) => close()));
			await admin.raw('drop database if exists it_tenants_login with (force)');
			await admin.raw('drop role if exists it_login');
			await admin.destroy();
		}
	});

	it.runIf(storeNames.includes('mongodb'))(
		'is checked against admin unless authSource says otherwise, on mongodb',
		async () => {
			const database = 'it_tenants_login';
			const admin = await MongoClient.connect('mongodb://127.0.0.1:57017');
			const roles = [{ role: 'readWrite', db: database }];
			const login = { user: 'it_login', password: 'first' };
			const server = { type: 'mongodb' as const, host: '127.0.0.1', port: 57017 };
			const connectionString = `mongodb://it_login:first@127.0.0.1:57017/?authSource=${database}`;
			const dropUsers = () =>
				Promise.allSettled(
					[database, 'admin'].map((name) => admin.db(name).command({ dropUser: 'it_login' }))
				);
			try {
				await dropUsers();
				const createUser = { createUser: 'it_login', pwd: 'first', roles };
				await admin.db(database).command(createUser);
				await expect(openSource({ ...server, ...login, database })).rejects.toThrow(
					'Authentication failed'
				);
				const own = await openSource({ type: 'mongodb', connectionString, database });
				expect(own.source.db.databaseName).toBe(database);
				await own.close();

				await admin.db('admin').command(createUser);
				const central = await openSource({ ...server, ...login, database });
				expect(central.source.db.databaseName).toBe(database);
				await central.close();
			} finally {
				await dropUsers();
				await admin.close();
			}
		}
	);
});
