import knex, { type Knex } from 'knex';
import { MongoClient, type Db } from 'mongodb';

/**
 * One database the shared model suite runs against. `reset` empties the test tables before each
 * test; `pipeline` is the store's own way to say "only widgets whose role is active", so the
 * same pipeline test can run everywhere.
 */
export type TestStore = {
	name: string;
	kind: 'sql' | 'mongo';
	storeType: string;
	db: Knex | Db;
	reset: () => Promise<void>;
	pipeline: unknown;
	close: () => Promise<void>;
};

const roles = [
	{ code: 'admin', active: true },
	{ code: 'guest', active: false }
];

/** The widget table, the role table it joins, and (on Postgres) the same widget table in a second schema. */
const createSqlTables = async (db: Knex, schema?: string) => {
	const builder = schema ? db.schema.withSchema(schema) : db.schema;
	await builder.dropTableIfExists('widgets');
	await builder.createTable('widgets', (t) => {
		t.increments('id').primary();
		t.string('name').notNullable();
		t.string('email').notNullable().unique();
		t.integer('age');
		t.string('secret');
		t.string('roleCode');
	});
	if (!schema) {
		await db.schema.dropTableIfExists('roles');
		await db.schema.createTable('roles', (t) => {
			t.string('code').primary();
			t.boolean('active').notNullable();
		});
		await db('roles').insert(roles);
	}
};

const sqlStore =
	(name: string, config: Knex.Config, schemas: string[] = []): (() => Promise<TestStore>) =>
	async () => {
		const db = knex(config);
		for (const schema of schemas) {
			await db.raw('create schema if not exists ??', [schema]);
			await createSqlTables(db, schema);
		}
		await createSqlTables(db);
		return {
			name,
			kind: 'sql',
			storeType: config.client as string,
			db,
			reset: async () => {
				await db('widgets').del();
				for (const schema of schemas) {
					await db('widgets').withSchema(schema).del();
				}
			},
			pipeline: (q: Knex.QueryBuilder) =>
				q.join('roles', 'roles.code', 'widgets.roleCode').where('roles.active', true),
			close: () => db.destroy()
		};
	};

const mongoStore = async (): Promise<TestStore> => {
	const client = await MongoClient.connect('mongodb://127.0.0.1:57017', {
		serverSelectionTimeoutMS: 5000
	});
	const db = client.db('appbee_it');
	await db.dropDatabase();
	await db.collection('widgets').createIndex({ email: 1 }, { unique: true });
	await db.collection('roles').insertMany(roles.map((role) => ({ ...role })));
	return {
		name: 'mongodb',
		kind: 'mongo',
		storeType: 'mongodb',
		db,
		reset: async () => {
			await db.collection('widgets').deleteMany({});
		},
		pipeline: () => [
			{ $lookup: { from: 'roles', localField: 'roleCode', foreignField: 'code', as: 'role' } },
			{ $match: { 'role.active': true } },
			{ $project: { role: 0 } }
		],
		close: () => client.close()
	};
};

const all: Record<string, () => Promise<TestStore>> = {
	sqlite: sqlStore('sqlite', {
		client: 'sqlite3',
		connection: { filename: ':memory:' },
		useNullAsDefault: true,
		pool: { min: 1, max: 1 }
	}),
	pg: sqlStore(
		'pg',
		{ client: 'pg', connection: 'postgres://appbee:appbee@127.0.0.1:55432/appbee' },
		['sales']
	),
	mysql: sqlStore('mysql', {
		client: 'mysql2',
		connection: 'mysql://appbee:appbee@127.0.0.1:53306/appbee'
	}),
	mongodb: mongoStore
};

// Redis is not a model store: it backs the event bus, queues, captchas and Socket.IO
// (integration/redis.test.ts), so the model suite leaves it out.
const REDIS = 'redis';
const requested = (process.env.APPBEE_IT_STORES ?? [...Object.keys(all), REDIS].join(','))
	.split(',')
	.map((name) => name.trim())
	.filter(Boolean);

/** The stores to test: all of them, or those named in APPBEE_IT_STORES (comma separated). */
export const storeNames = requested.filter((name) => {
	if (name !== REDIS && !all[name]) {
		throw new Error(
			`Unknown integration store '${name}'. Known: ${[...Object.keys(all), REDIS].join(', ')}.`
		);
	}
	return name !== REDIS;
});

/** Whether to run the Redis suite (the redis service in docker-compose.yml). */
export const redisEnabled = requested.includes(REDIS);

export const openStore = (name: string) => all[name]();
