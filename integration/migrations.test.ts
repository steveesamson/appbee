import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import knex, { type Knex } from 'knex';
import { MongoClient, type Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DB, MigrationResult, Source, StoreConfig } from '$lib/types.js';
import { openSource } from '$lib/tools/data-source.js';
import { setLogLevel } from '$lib/tools/logger.js';
import { HISTORY, LOCK, runMigrations, type NamedMigration } from '$lib/tools/migration-runner.js';
import { connection } from './migrations-app/connection.js';
import { storeNames } from './stores.js';

// Not openStore: it recreates the tables of the model suite, which runs at the same time.
const stores: Record<string, StoreConfig> = {
	sqlite: { type: 'sqlite3', database: ':memory:' },
	pg: { type: 'pg', connectionString: 'postgres://appbee:appbee@127.0.0.1:55432/appbee' },
	mysql: { type: 'mysql2', connectionString: 'mysql://appbee:appbee@127.0.0.1:53306/appbee' },
	mongodb: {
		type: 'mongodb',
		connectionString: 'mongodb://127.0.0.1:57017',
		database: 'it_migrations_runner'
	}
};
const tables = ['mig_a', 'mig_b', 'mig_c'];

describe.each(storeNames)('migrations on %s', (storeName) => {
	let source: Source;
	let close: () => Promise<unknown>;
	const isSql = () => storeName !== 'mongodb';
	const sql = () => source.db as Knex;
	const mongo = () => source.db as Db;

	const exists = async (name: string) =>
		isSql()
			? sql().schema.hasTable(name)
			: (await mongo().listCollections({ name }).toArray()).length > 0;
	const drop = async (name: string) => {
		if (isSql()) await sql().schema.dropTableIfExists(name);
		else await mongo().collection(name).drop();
	};
	const creates = (name: string, table: string): NamedMigration => ({
		name,
		up: (db: DB) =>
			db.schema
				? db.schema.createTable(table, (t: Knex.CreateTableBuilder) => t.increments('id'))
				: db.createCollection(table),
		down: (db: DB) => (db.schema ? db.schema.dropTable(table) : db.collection(table).drop())
	});
	const a = creates('001_a', 'mig_a');
	const b = creates('002_b', 'mig_b');
	const c = creates('003_c', 'mig_c');
	const fails: NamedMigration = {
		name: '002_fails',
		up: async () => {
			throw new Error('no good');
		}
	};

	beforeAll(async () => {
		setLogLevel('silent');
		({ source, close } = await openSource(stores[storeName]));
	});
	beforeEach(async () => {
		for (const name of [...tables, HISTORY, LOCK]) await drop(name);
	});
	afterAll(async () => {
		for (const name of [...tables, HISTORY, LOCK]) await drop(name);
		await close();
	});

	it('runs what is pending once, in order, and reverts the last batch', async () => {
		expect(await runMigrations(source, [a, b], 'status')).toEqual({
			ran: [],
			applied: [],
			pending: ['001_a', '002_b']
		});
		expect((await runMigrations(source, [a, b], 'up')).ran).toEqual(['001_a', '002_b']);
		expect((await runMigrations(source, [a, b], 'up')).ran).toEqual([]);
		expect((await runMigrations(source, [a, b, c], 'up')).ran).toEqual(['003_c']);
		expect(await exists('mig_c')).toBe(true);

		expect(await runMigrations(source, [a, b, c], 'down')).toEqual({
			ran: ['003_c'],
			applied: ['001_a', '002_b'],
			pending: ['003_c']
		});
		expect(await exists('mig_c')).toBe(false);
		expect((await runMigrations(source, [a, b, c], 'down')).ran).toEqual(['002_b', '001_a']);
		expect((await runMigrations(source, [a, b, c], 'down')).ran).toEqual([]);
		expect(await exists('mig_a')).toBe(false);
	});

	it('runs an older migration that arrives late', async () => {
		await runMigrations(source, [a, c], 'up');
		const late = await runMigrations(source, [a, b, c], 'up');
		expect(late.ran).toEqual(['002_b']);
		expect(late.pending).toEqual([]);
	});

	it('stops at a failure, names it, and can go on once it is fixed', async () => {
		await expect(runMigrations(source, [a, fails, c], 'up')).rejects.toThrow('002_fails: no good');
		expect(await exists('mig_c')).toBe(false);
		const { applied } = await runMigrations(source, [a, fails, c], 'status');
		// PostgreSQL and SQLite undo the whole run. MySQL and MongoDB keep what was done before.
		const undone = ['pg', 'sqlite'].includes(storeName);
		expect(applied).toEqual(undone ? [] : ['001_a']);
		expect(await exists('mig_a')).toBe(!undone);

		// Nothing stays locked.
		const fixed = { ...creates('002_fails', 'mig_b') };
		await runMigrations(source, [a, fixed, c], 'up');
		for (const table of tables) expect(await exists(table)).toBe(true);
	});

	it('refuses a step that returns nothing, since its work may never run', async () => {
		const forgetful: NamedMigration = { name: '001_forgot', up: () => {} };
		await expect(runMigrations(source, [forgetful], 'up')).rejects.toThrow(
			'001_forgot: up() must return its work'
		);
		expect((await runMigrations(source, [forgetful], 'status')).pending).toEqual(['001_forgot']);
	});

	it('refuses to revert a batch with a migration that has no down, before reverting any', async () => {
		const oneWay = { ...a, down: undefined };
		await runMigrations(source, [oneWay, b], 'up');
		await expect(runMigrations(source, [oneWay, b], 'down')).rejects.toThrow(
			"001_a can't be reverted"
		);
		expect(await exists('mig_b')).toBe(true);
	});

	it('refuses to go on when an applied migration is gone', async () => {
		await runMigrations(source, [a, b], 'up');
		await expect(runMigrations(source, [a, c], 'up')).rejects.toThrow('002_b ran on this database');
	});

	it('is locked while another process migrates, until unlocked', async () => {
		await runMigrations(source, [a], 'up');
		if (isSql()) await sql()(LOCK).update({ is_locked: 1 });
		else await mongo().collection<{ _id: string }>(LOCK).insertOne({ _id: 'lock' });
		await expect(runMigrations(source, [a, b], 'up')).rejects.toThrow('another process');
		expect((await runMigrations(source, [a, b], 'unlock')).pending).toEqual(['002_b']);
		expect((await runMigrations(source, [a, b], 'up')).ran).toEqual(['002_b']);
	});

	it.runIf(storeName === 'pg')(
		'runs each migration once when two processes start together',
		async () => {
			await runMigrations(source, [a], 'up');
			const both = await Promise.all([1, 2].map(() => runMigrations(source, [a, b, c], 'up')));
			expect(both.flatMap(({ ran }) => ran).sort()).toEqual(['002_b', '003_c']);
		}
	);

	it.runIf(storeName === 'pg')('runs a migration outside a transaction when asked', async () => {
		const index = (transaction?: boolean): NamedMigration => ({
			name: '002_index',
			up: (db: DB) => db.raw('create index concurrently mig_a_index on mig_a (id)'),
			transaction
		});
		await runMigrations(source, [a], 'up');
		await expect(runMigrations(source, [a, index()], 'up')).rejects.toThrow('transaction block');
		expect((await runMigrations(source, [a, index(false)], 'up')).ran).toEqual(['002_index']);
	});
});

const kinds = { sqlite: 'sqlite3', pg: 'pg', mongodb: 'mongodb' } as const;
const selected = (Object.keys(kinds) as (keyof typeof kinds)[]).filter((name) =>
	storeNames.includes(name)
);

describe.each(selected)('migrate, for an app with tenants on %s', (name) => {
	const base = join(import.meta.dirname, 'migrations-app');
	const names = ['core', 'fixed', 'acme', 'broken', 'globex', 'initech'];
	let dir: string;

	const withDb = async <T>(database: string, work: (db: DB) => Promise<T>) => {
		const { source, close } = await openSource(connection(database));
		try {
			return await work(source.db);
		} finally {
			await close();
		}
	};
	const register = (tenant: string, secret: string, active = true) =>
		withDb('core', async (db) => {
			const row = { name: tenant, secret, active };
			await (name === 'mongodb'
				? db.collection('tenants').insertOne(row)
				: db('tenants').insert(row));
		});
	const ran = (results: MigrationResult[]) => results.map(({ store, ran }) => [store, ran]);
	const failure = async (work: Promise<unknown>) => {
		const error = await work.then(
			() => undefined,
			(e: unknown) => e
		);
		expect(error).toBeInstanceOf(lib.MigrationError);
		return error as InstanceType<typeof lib.MigrationError>;
	};
	let encrypted: (plain: string) => Promise<string>;

	/** A fresh copy of the modules for each store, since an app's config is read only once. */
	const load = async () => {
		vi.resetModules();
		const [migrate, configurer, state, security, shutdown, logger] = await Promise.all([
			import('$lib/tools/migrate.js'),
			import('$lib/utils/configurer.js'),
			import('$lib/tools/app-state.js'),
			import('$lib/tools/security.js'),
			import('$lib/tools/shutdown.js'),
			import('$lib/tools/logger.js')
		]);
		logger.setLogLevel('silent');
		return { ...migrate, ...configurer, ...state, ...security, ...shutdown };
	};
	let lib: Awaited<ReturnType<typeof load>>;
	const migrate = (...args: Parameters<typeof lib.migrate>) => lib.migrate(...args);

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'appbee-migrations-'));
		vi.stubEnv('APPBEE_IT_MIGRATIONS', kinds[name]);
		vi.stubEnv('APPBEE_IT_MIGRATIONS_DIR', dir);
		if (name === 'pg') {
			const admin = knex({
				client: 'pg',
				connection: 'postgres://appbee:appbee@127.0.0.1:55432/appbee'
			});
			for (const database of names) {
				await admin.raw('drop database if exists ?? with (force)', [`it_migrations_${database}`]);
				await admin.raw('create database ??', [`it_migrations_${database}`]);
			}
			await admin.destroy();
		}
		if (name === 'mongodb') {
			const client = await MongoClient.connect('mongodb://127.0.0.1:57017');
			for (const database of names) await client.db(`it_migrations_${database}`).dropDatabase();
			await client.close();
		}
		lib = await load();
		const { default: security } = await import('./migrations-app/config/security.js');
		encrypted = async (plain) => {
			lib.appState({ env: { security: security.core } as never });
			try {
				return await (await lib.useEncrypt()).encrypt(plain);
			} finally {
				lib.appState({ env: undefined });
			}
		};
	});
	afterAll(async () => {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	});

	it('migrates core, then the tenants, on a new installation', async () => {
		expect(ran(await migrate(base))).toEqual([
			['core', ['001_create_tenants']],
			['fixed', ['001_create_notes']]
		]);
		expect(ran(await migrate(base))).toEqual([
			['core', []],
			['fixed', []]
		]);
		expect(lib.pendingShutdowns()).toBe(0);
	});

	it("migrates a new tenant's database before it is registered", async () => {
		const [result] = await migrate(base, { connection: connection('acme') });
		expect(result.ran).toEqual(['001_create_notes']);
		await register('acme', await encrypted('acme'));
		expect(ran(await migrate(base, { tenant: 'acme' }))).toEqual([['acme', []]]);
	});

	it('goes on past a tenant that fails, and reports both', async () => {
		await register('broken', 'not encrypted');
		await register('globex', await encrypted('globex'));
		await register('initech', await encrypted('initech'), false);
		const { failures, results, message } = await failure(migrate(base, { tenant: '*' }));
		expect(failures.map(({ store }) => store)).toEqual(['broken']);
		expect(message).toContain('broken: decrypt');
		expect(ran(results)).toEqual([
			['fixed', []],
			['acme', []],
			['globex', ['001_create_notes']]
		]);
		expect(lib.pendingShutdowns()).toBe(0);
	});

	it('does not migrate a suspended tenant by name, but does by connection', async () => {
		expect((await failure(migrate(base, { tenant: 'initech' }))).message).toContain(
			'no such tenant'
		);
		const [result] = await migrate(base, { connection: connection('initech') });
		expect(result.pending).toEqual([]);
	});

	it('uses what a running app has loaded, and leaves its connections open', async () => {
		await lib.configureMigrations(base);
		const { env } = lib.appState();
		const security = { core: { encryptionKey: 'integration-encryption-key-of-32-chars!' } };
		lib.appState({ env: { security: security.core } as never });
		const open = lib.components.dataSources.core;
		try {
			expect(ran(await migrate(base, { tenant: 'acme' }))).toEqual([['acme', []]]);
			expect(lib.components.dataSources.core).toBe(open);
			const rows =
				name === 'mongodb' ? open.db.collection('tenants').find().toArray() : open.db('tenants');
			expect(await rows).toHaveLength(4);
		} finally {
			lib.appState({ env });
			await lib.runShutdown();
		}
	});

	it('lists and reverts one database', async () => {
		const status = { store: 'core', ran: [], applied: ['001_create_tenants'], pending: [] };
		expect(await migrate(base, { action: 'status', store: 'core' })).toEqual([status]);
		expect(ran(await migrate(base, { action: 'down', tenant: 'fixed' }))).toEqual([
			['fixed', ['001_create_notes']]
		]);
	});

	it.each([
		[{ action: 'down' as const }, "'down' needs a store, tenant or connection"],
		[{ action: 'unlock' as const }, "'unlock' needs a store, tenant or connection"],
		[{ store: 'core', tenant: 'acme' }, 'only one of'],
		[{ tenant: '' }, 'must be names'],
		[{ store: 'fixed' }, "'fixed' is a tenant"],
		[{ store: 'cache' }, "no SQL or MongoDB connection 'cache'"],
		[{ tenant: 'core' }, 'not a tenant'],
		[{ connection: { type: 'redis' as const } }, 'must be SQL or MongoDB']
	])('refuses %j', async (options, message) => {
		await expect(migrate(base, options)).rejects.toThrow(message);
	});
});
