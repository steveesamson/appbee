import { describe, it, expect, beforeAll, vi } from 'vitest';
import { sqlModel } from './sql-model.js';
import type { AppModel, Model } from '#lib/index.js';
import { commonModel } from '../common.js';
import { Db, data, fixture } from '#testapp/index.js';

let model: AppModel;
describe('sql-model.js', () => {
	beforeAll(() => {
		const defaultModel = fixture<Model>({
			schema: {
				id: 'number',
				email: 'string',
				name: 'string'
			},
			insertKey: 'id',
			searchPath: ['name', 'email'],
			db: Db,
			excludes: ['exclude1', 'exclude2'],
			uniqueKeys: ['id', 'email']
		});
		const common = commonModel('User');
		const _model = sqlModel(common);
		model = Object.assign({}, _model, defaultModel) as AppModel;
	});

	describe('sqlModel', () => {
		it('should be defined', () => {
			expect(sqlModel).toBeDefined();
			expect(sqlModel).toBeTypeOf('function');
		});
	});

	describe('find', () => {
		it('should be defined', () => {
			expect(model.find).toBeDefined();
			expect(model.find).toBeTypeOf('function');
		});

		it('should return an array of records', async () => {
			const output = await model.find({ query: {} });
			expect(output).toEqual({ recordCount: 1, data: [data] });
		});
		it('should return an array of records with not recordCount', async () => {
			const output = await model.find({ query: {}, beeSkipCount: true });
			expect(output).toEqual({ data: [data] });
		});
		it('should return a record', async () => {
			const output = await model.find({ query: { id: data.id } });
			expect(output).toEqual({ data });
		});
	});

	describe('create', () => {
		it('should be defined', () => {
			expect(model.create).toBeDefined();
			expect(model.create).toBeTypeOf('function');
		});

		it('should return valid object for an item', async () => {
			model.storeType = 'pg';
			const output = await model.create({ data });
			expect(output).toEqual({ data });
			model.storeType = 'mysql';
		});
		it('should return valid object for an item array', async () => {
			const output = await model.create({ data: [data] });
			expect(output).toEqual({ data: [data] });
		});
		it('should return an error with no result', async () => {
			const oldInsert = Db.prototype.insert;
			Db.prototype.insert = async function () {
				return [];
			};
			const output = await model.create({ data: [] });
			expect(output).toEqual({ error: 'No record was inserted.', status: 500 });
			Db.prototype.insert = oldInsert;
		});
	});

	describe('update', () => {
		it('should be defined', () => {
			expect(model.update).toBeDefined();
			expect(model.update).toBeTypeOf('function');
		});

		it('should return {data:{}}', async () => {
			const output = await model.update({
				query: { id: 1 },
				data: { email: 'me@me.com', name: 'Steve' }
			});
			expect(output).toEqual({ data });
		});
		it('should return {data:{}} with where clause', async () => {
			model.storeType = 'pg';
			const output = await model.update({
				query: { id: 1 },
				data: { email: 'me@me.com', name: 'Steve' }
			});
			expect(output).toEqual({ data });
		});
		it('re-reads the updated rows by key, so changing the filtered field still finds them', async () => {
			const calls: { method: string; args: unknown[] }[] = [];
			const chain: Record<string, unknown> = new Proxy(
				{},
				{
					get: (_t, prop) => {
						if (prop === 'then') return undefined;
						return (...args: unknown[]) => {
							calls.push({ method: String(prop), args });
							if (prop === 'select') return Promise.resolve([{ id: 7 }]);
							if (prop === 'update') return Promise.resolve(1);
							return chain;
						};
					}
				}
			);
			const find = vi.fn(async () => ({ data: { id: 7, email: 'new@x.com' } }));
			const m = { ...model, db: () => chain, find, storeType: 'mysql' } as unknown as AppModel;
			const output = await m.update({
				query: { email: 'old@x.com' },
				data: { email: 'new@x.com' }
			});
			expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: 7 } }));
			expect(output).toEqual({ data: { id: 7, email: 'new@x.com' } });
			expect(
				calls.some(
					(c) => c.method === 'whereIn' && c.args[1] && (c.args[1] as unknown[]).includes(7)
				)
			).toBe(true);
		});
		it('answers 404 and writes nothing when no row matches', async () => {
			const update = vi.fn();
			const chain: Record<string, unknown> = new Proxy(
				{},
				{
					get: (_t, prop) =>
						prop === 'then'
							? undefined
							: prop === 'select'
								? async () => []
								: prop === 'update'
									? update
									: () => chain
				}
			);
			const m = { ...model, db: () => chain, find: vi.fn() } as unknown as AppModel;
			const output = await m.update({ query: { email: 'nobody@x.com' }, data: { name: 'x' } });
			expect(output).toEqual({ error: 'No matching record was found.', status: 404 });
			expect(update).not.toHaveBeenCalled();
		});
		it('should return an error with no query', async () => {
			model.storeType = 'pg';
			const output = await model.update(fixture({ data: { email: 'me@me.com', name: 'Steve' } }));
			expect(output).toEqual({ error: 'You need a query object to update any model', status: 400 });
		});
	});

	describe('destroy', () => {
		it('should be defined', () => {
			expect(model.destroy).toBeDefined();
			expect(model.destroy).toBeTypeOf('function');
		});

		it('returns the deleted record', async () => {
			const output = await model.destroy({ query: { id: data.id } });
			expect(output).toEqual({ data });
		});
		it('should return an error with no id/where clause', async () => {
			const output = await model.destroy(fixture({}));
			expect(output).toEqual({ error: 'You need a query object to delete any model', status: 400 });
		});
	});
});
