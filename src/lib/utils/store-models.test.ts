import { expect, describe, it, beforeAll, afterAll } from 'vitest';
import { base, clearMocks, mockModules, fixture } from '@testapp/index.js';
import loader from './loader.js';
import { baseModel, makeModel } from './store-models.js';
import type { Model, Source } from '../types.js';
const useSource = (): Source => fixture<Source>({ db: {}, storeType: 'mysql' });
const user = fixture<Model>({
	schema: {
		id: 'int',
		upline: 'int',
		backlog: 'int',
		username: 'string',
		email: 'string',
		password: 'string',
		first_name: 'string',
		last_name: 'string',
		phone: 'string',
		country: 'string',
		gender: 'string',
		status: 'string',
		bank: 'int',
		account_name: 'string',
		account_no: 'string',
		created_time: 'string'
	},
	// store: 'people',
	searchPath: ['username', 'account_name'],
	insertKey: 'id',
	uniqueKeys: ['id']
});

describe('store-models.js', () => {
	beforeAll(() => {
		mockModules();
	});

	afterAll(() => {
		clearMocks();
	});
	describe('setup', () => {
		it('should define baseModel', () => {
			expect(baseModel).toBeDefined();
			expect(baseModel).toBeTypeOf('function');
		});

		it('should define makeModel', () => {
			expect(makeModel).toBeDefined();
			expect(makeModel).toBeTypeOf('function');
		});
	});
	describe('baseModel functionality', () => {
		it('should return default model as baseModel', () => {
			const model: Model = baseModel('users');
			expect(model).toBeDefined();
			expect(model.storeType).toBe('');
			expect(model.collection).toBe('users');
			expect(model.instanceName).toBe('Users');
		});

		it('should return a default model with custom collection', () => {
			const model: Model = baseModel('users', '', 'people');
			expect(model).toBeDefined();
			expect(model.storeType).toBe('');
			expect(model.collection).toBe('people');
			expect(model.instanceName).toBe('Users');
		});
	});

	describe('makeModel functionality', () => {
		it('should return model with ReqAware and no db in a multi-tenant app', async () => {
			const { loadConfig } = loader(base);
			const { store } = await loadConfig();
			const models: Models = {} as Models;
			makeModel('users', user, { store, models, useSource, multiTenant: true });
			expect(models.Users).toBeDefined();
			expect(models.Users).toBeTypeOf('function');
			const Users = models.Users({});
			expect(Users.collection).toBe('users');
			expect(Users.instanceName).toBe('Users');
			expect(Users.db).toBeUndefined();
		});
		it('should return model with ReqAware db', async () => {
			const { loadConfig } = loader(base);
			const { store } = await loadConfig();
			const models: Models = {} as Models;

			makeModel('users', user, { store, models, useSource });
			expect(models.Users).toBeDefined();
			expect(models.Users).toBeTypeOf('function');
			const Users = models.Users({ source: { storeType: 'mysql', db: {} } });
			expect(Users.collection).toBe('users');
			expect(Users.instanceName).toBe('Users');
			expect(Users.aware()).toBeDefined();
		});

		it('should return model when preferred store is set', async () => {
			const { loadConfig } = loader(base);
			const { store } = await loadConfig();
			const models: Models = {} as Models;
			makeModel('users', { ...user, store: 'people' }, { store, models, useSource });
			expect(models.Users).toBeDefined();
			expect(models.Users).toBeTypeOf('function');
			const Users = models.Users({ source: { storeType: 'mysql', db: {} } });
			expect(Users.collection).toBe('users');
			expect(Users.instanceName).toBe('Users');
		});

		it('should throw error when invalid model.store is set', async () => {
			const { loadConfig } = loader(base);
			const { store } = await loadConfig();
			const models: Models = {} as Models;

			expect(() =>
				makeModel('users', { ...user, store: 'pee' }, { store, models, useSource })
			).toThrowError(/Module/);
		});
		it('should throw error when invalid model.store is set', async () => {
			const { loadConfig } = loader(base);
			const { store } = await loadConfig();
			const models: Models = {} as Models;

			makeModel(
				'users',
				{ ...user, store: 'people' },
				{ store, models, useSource: () => undefined as unknown as Source }
			);
			expect(models.Users).toBeDefined();
			expect(models.Users).toBeTypeOf('function');
			expect(() => models.Users({})).toThrowError(/Null/);
		});
	});

	describe('connections', () => {
		const sources: Record<string, Source> = {
			core: fixture<Source>({ db: { name: 'core' }, storeType: 'mysql' }),
			people: fixture<Source>({ db: { name: 'people' }, storeType: 'mysql' }),
			acme: fixture<Source>({ db: { name: 'acme' }, storeType: 'mysql' })
		};
		const byName = (name: string) => sources[name];
		const build = async (multiTenant: boolean) => {
			const { loadConfig } = loader(base);
			const { store } = await loadConfig();
			const models: Models = {} as Models;
			makeModel('users', user, { store, models, useSource: byName, multiTenant });
			makeModel(
				'plans',
				{ ...user, store: 'people' },
				{ store, models, useSource: byName, multiTenant }
			);
			return models as unknown as Record<string, (req?: object) => { db: unknown }>;
		};

		it('falls back to core when a single-tenant model gets no connection', async () => {
			const models = await build(false);
			expect(models.Users({}).db).toBe(sources.core.db);
			expect(models.Users().db).toBe(sources.core.db);
		});

		it('gives a multi-tenant model no default connection', async () => {
			const models = await build(true);
			expect(models.Users({}).db).toBeUndefined();
		});

		it("uses the request's connection when it has one", async () => {
			const models = await build(false);
			expect(models.Users({ source: sources.acme }).db).toBe(sources.acme.db);
		});

		it("doesn't let a model with its own store change the request's connection", async () => {
			const models = await build(true);
			const req = { source: sources.acme };
			expect(models.Plans(req).db).toBe(sources.people.db);
			expect(req.source).toBe(sources.acme);
			expect(models.Users(req).db).toBe(sources.acme.db);
		});
	});
});
