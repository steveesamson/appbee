import { expect, it, describe, beforeAll, afterAll, vi } from 'vitest';
import { clearMocks, mockModules, base, fixture } from '@testapp/index.js';
import type { Configuration } from '../types.js';
import loader from '../utils/loader.js';
import { configureSources, createSource, toKnexConnection } from './data-source.js';

let storeMap;
describe('data-source.js', () => {
	beforeAll(async () => {
		mockModules();
		const { loadConfig } = loader(base);
		const config: Configuration = await loadConfig();
		storeMap = config.store;
	});
	afterAll(() => {
		clearMocks();
	});

	describe('configureSource', () => {
		it('should return empty store list for empty storeMap', async () => {
			const config = await configureSources({});
			expect(config).toEqual({});
		});

		it('should return the correct store list', async () => {
			const config = await configureSources(storeMap!);
			expect(Object.keys(config!)).toEqual([
				'core',
				'people',
				'post',
				'article',
				'queue',
				'message'
			]);
		});

		it('should return the correct store type for core[mongodb]', async () => {
			const core = storeMap!['core'];
			const stores = await configureSources(storeMap!);
			const store = stores?.core;
			expect(store).toBeDefined();
			expect(store.db).toBeDefined();
			expect(store.db.collection).toBeTypeOf('function');
			expect(store.storeType).toBeDefined();
			expect(store.storeType).toBe(core.type);
		});
		it('should return the correct store type for people[sql]', async () => {
			const peeps = storeMap!['people'];
			const stores = await configureSources(storeMap!);
			const store = stores?.people;
			expect(store).toBeDefined();
			expect(store.db).toBeDefined();
			// The source must be the knex instance itself, called by models as db(table).
			expect(store.db).toBeTypeOf('function');
			expect(store.db('users').insert).toBeTypeOf('function');
			expect(store.storeType).toBeDefined();
			expect(store.storeType).toBe(peeps.type);
		});
		it('should return the correct store type for queue[redis]', async () => {
			const queue = storeMap!['queue'];
			const stores = await configureSources(storeMap!);
			const store = stores?.queue;
			expect(store).toBeDefined();
			expect(store.db).toBeDefined();
			expect(store.db).toBeTypeOf('object');
			expect(store.db.connect).toBeDefined();
			expect(store.db.connect).toBeTypeOf('function');
			expect(store.storeType).toBeDefined();
			expect(store.storeType).toBe(queue.type);
		});
		it('should return the undefined store type for cassandra[cassandra] (unsupported store type)', async () => {
			const stores = await configureSources(storeMap!);
			const store = stores?.cassandra;
			expect(store).toBeUndefined();
		});
	});
	describe('createSource', () => {
		it('should return the correct store type for core', async () => {
			const core = storeMap!['core'];
			const coreSource = await createSource(core);
			expect(coreSource).toBeDefined();
			expect(coreSource.db).toBeDefined();
			expect(coreSource.storeType).toBe(core.type);
		});
		it('should return the correct store type for people', async () => {
			const people = storeMap!['people'];
			const peepSource = await createSource(people);
			expect(peepSource).toBeDefined();
			expect(peepSource.db).toBeDefined();
			expect(peepSource.storeType).toBe(people.type);
		});
		it('should use connectionString for the post config', async () => {
			const post = storeMap!['post'];
			post.connectionString = 'connectionString';
			const postSource = await createSource(post);
			expect(postSource).toBeDefined();
			expect(postSource.db).toBeDefined();
			expect(postSource.storeType).toBe(post.type);
		});
		it('should use connectionString for the post config', async () => {
			const post = storeMap!['post'];
			post.connectionString = 'connectionString';
			const postSource = await createSource(post);
			expect(postSource).toBeDefined();
			expect(postSource.db).toBeDefined();
			expect(postSource.storeType).toBe(post.type);
		});
	});

	describe('toKnexConnection', () => {
		it('passes a connection string through, builds an object otherwise', () => {
			expect(toKnexConnection({ type: 'pg', connectionString: 'postgres://x', host: 'h' })).toBe(
				'postgres://x'
			);
			expect(
				toKnexConnection({ type: 'mysql', host: 'h', user: 'u', password: 'p', database: 'd' })
			).toEqual({ host: 'h', user: 'u', password: 'p', database: 'd' });
			expect(toKnexConnection({ type: 'pg', host: 'h', port: 5433 })).toMatchObject({
				host: 'h',
				port: 5433
			});
			expect(toKnexConnection({ type: 'sqlite3', database: '/tmp/app.db' })).toEqual({
				filename: '/tmp/app.db'
			});
		});
	});

	describe('createSource settings', () => {
		const lastKnexConfig = async () => {
			const { default: knex } = await import('knex');
			return vi.mocked(knex).mock.calls.at(-1)?.[0] as Record<string, unknown>;
		};
		const lastMongoUrl = async () => {
			const { MongoClient } = await import('mongodb');
			return vi.mocked(MongoClient).mock.calls.at(-1)?.[0];
		};

		it('opens SQLite in memory without a database, with NULL as the default', async () => {
			await createSource({ type: 'sqlite3' });
			expect(await lastKnexConfig()).toMatchObject({
				client: 'sqlite3',
				connection: { filename: ':memory:' },
				useNullAsDefault: true
			});
		});

		it('leaves useNullAsDefault to knex for other SQL clients', async () => {
			await createSource({ type: 'pg', host: 'db', database: 'shop' });
			const config = await lastKnexConfig();
			expect(config).toMatchObject({ client: 'pg', connection: { host: 'db', database: 'shop' } });
			expect(config).not.toHaveProperty('useNullAsDefault');
		});

		it('closes the SQL pool on shutdown', async () => {
			const { default: knex } = await import('knex');
			const destroy = vi.fn();
			vi.mocked(knex).mockImplementationOnce(() => Object.assign(vi.fn(), { destroy }) as never);
			const { runShutdown } = await import('./shutdown.js');
			await createSource({ type: 'mysql2', database: 'shop' });
			await runShutdown();
			expect(destroy).toHaveBeenCalledOnce();
		});

		it('builds the MongoDB URL with encoded credentials', async () => {
			await createSource({
				type: 'mongodb',
				host: 'mongo',
				port: 27017,
				user: 'app@shop',
				password: 'p@ss/word',
				database: 'shop'
			});
			expect(await lastMongoUrl()).toBe('mongodb://app%40shop:p%40ss%2Fword@mongo:27017');
		});

		it('builds the MongoDB URL for a user without a password', async () => {
			await createSource({ type: 'mongodb', host: 'mongo', port: 27017, user: 'app' });
			expect(await lastMongoUrl()).toBe('mongodb://app:@mongo:27017');
		});

		it('builds the MongoDB URL without credentials', async () => {
			await createSource({ type: 'mongodb', host: 'mongo', port: 27017 });
			expect(await lastMongoUrl()).toBe('mongodb://mongo:27017');
		});

		it('prefers a MongoDB connection string', async () => {
			await createSource({ type: 'mongodb', host: 'ignored', connectionString: 'mongodb+srv://x' });
			expect(await lastMongoUrl()).toBe('mongodb+srv://x');
		});
	});

	describe('createSource & configureSources Error', () => {
		beforeAll(async () => {
			const { MongoClient } = await import('mongodb');
			const { default: knex } = await import('knex');
			const { createClient } = await import('redis');

			// vi.mocked(MongoClient).mockReturnValue({
			// 	connect: async () => {
			// 		throw new Error('Unable to connect');
			// 	}
			// });
			vi.mocked(MongoClient.prototype.connect).mockImplementation(async () => {
				throw new Error('Unable to connect');
			});
			vi.mocked(knex).mockImplementation(() => {
				throw new Error('Unable to connect');
			});
			vi.mocked(createClient).mockReturnValue(
				fixture({
					on: () => {},
					connect: async () => {
						throw new Error('Unable to connect');
					}
				})
			);
		});
		it('configureSources: should return error object', async () => {
			await expect(async () => await configureSources(storeMap!)).rejects.toThrowError();
		});
		it('createSoure: should return an error object for error thrown [mongodb]', async () => {
			const post = storeMap!['post'];
			await expect(async () => await createSource(post)).rejects.toThrowError(/Unable to connect/);
		});

		it('createSoure: should return an error object for error thrown [sql]', async () => {
			const people = storeMap!['people'];
			await expect(async () => await createSource(people)).rejects.toThrowError(
				/Unable to connect/
			);
		});

		it('createSource: should reject an unsupported store type instead of hanging', async () => {
			await expect(createSource({ type: 'kafka' })).rejects.toThrowError(
				/Unsupported store type: kafka/
			);
		});

		it('createSoure: should return an error object for error thrown [redis]', async () => {
			const queue = storeMap!['queue'];
			await expect(async () => await createSource(queue)).rejects.toThrowError(/Unable to connect/);
		});
	});
});
