import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { AppModel, Model } from '#lib/index.js';
import { mongoDBModel } from './mongo-model.js';
import { commonModel } from '../common.js';
import { Mango, mongoData as data, fixture } from '#testapp/index.js';

let model: AppModel;
describe('mongo-model.js', () => {
	beforeAll(() => {
		const defaultModel = fixture<Model>({
			schema: {
				id: 'objectId',
				email: 'string',
				name: 'string'
			},
			storeType: 'mongo',
			insertKey: 'id',
			searchPath: ['name', 'email'],
			db: new Mango(),
			excludes: ['exclude1', 'exclude2'],
			uniqueKeys: ['id', 'email']
		});
		const common = commonModel('User');
		const _model = mongoDBModel(common);
		model = Object.assign({}, _model, defaultModel) as AppModel;
	});

	describe('mongoDBModel', () => {
		it('should be defined', () => {
			expect(mongoDBModel).toBeDefined();
			expect(mongoDBModel).toBeTypeOf('function');
		});
	});

	describe('find', () => {
		it('should be defined', () => {
			expect(model.find).toBeDefined();
			expect(model.find).toBeTypeOf('function');
		});

		it('should return an array of data', async () => {
			const output = await model.find({ query: {} });
			expect(output).toEqual({ recordCount: 1, data: [data] });
		});
		it('should return an array of data wit relaxExclude', async () => {
			const output = await model.find({ query: {}, beeSkipCount: true, relaxExclude: true });
			expect(output).toEqual({ data: [data] });
		});
		it('should return a single object as data', async () => {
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
			const output = await model.create({ data });
			expect(output).toEqual({ data });
		});
		it('should return valid object for an item array', async () => {
			const output = await model.create({ data: [data, data] });
			expect(output).toEqual({ data: [data] });
		});
		it('should return an error with no result', async () => {
			model.db = new Mango(true);
			const output = await model.create({ data: {} });
			expect(output).toEqual({ error: 'No record was inserted.', status: 500 });
			model.db = new Mango(false);
		});
	});

	describe('update', () => {
		it('should be defined', () => {
			expect(model.update).toBeDefined();
			expect(model.update).toBeTypeOf('function');
		});

		it('should return {data:{}}', async () => {
			const output = await model.update({
				query: { id: data.id },
				$set: { email: 'me@me.com', name: 'Steve' }
			});
			expect(output).toEqual({ data });
		});
		it('should return {data:{}} for key array', async () => {
			const output = await model.update({
				query: { id: [data.id] },
				$set: { email: 'me@me.com', name: 'Steve' }
			});
			expect(output).toEqual({ data: [data] });
		});

		it('should return {data:{}} with query', async () => {
			const output = await model.update({
				query: { id: data.id },
				$unset: { a: '', b: '', c: '' },
				$set: { email: 'me@me.com', name: 'Steve' }
			});
			expect(output).toEqual({ data });
		});
		it('re-reads the updated records by id, so changing the filtered field still finds them', async () => {
			const original = model.db;
			const originalFind = model.find;
			const find = vi.fn(async () => ({ data: { id: 'abc', email: 'new@x.com' } }));
			model.db = {
				collection: () => ({
					find: () => ({ toArray: async () => [{ _id: 'abc' }] }),
					updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
					updateMany: async () => ({ matchedCount: 1, modifiedCount: 1 })
				})
			};
			model.find = find as never;
			try {
				const output = await model.update({
					query: { email: 'old@x.com' },
					$set: { email: 'new@x.com' }
				});
				expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: 'abc' } }));
				expect(output).toEqual({ data: { id: 'abc', email: 'new@x.com' } });
			} finally {
				model.db = original;
				model.find = originalFind;
			}
		});
		it('should succeed when a record matched but nothing changed', async () => {
			const db = new Mango(false);
			const collection = db.collection();
			collection.updateOne = () => ({ matchedCount: 1, modifiedCount: 0 }) as never;
			const original = model.db;
			model.db = { collection: () => collection };
			const output = await model.update({ query: { id: data.id }, $set: { name: 'Samson' } });
			model.db = original;
			expect(output.error).toBeUndefined();
		});
		it('should return 409 when the database reports a duplicate key', async () => {
			const original = model.db;
			model.db = {
				collection: () => ({
					insertOne: async () => {
						throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
					}
				})
			};
			const output = await model.create({ data: { name: 'x' } });
			model.db = original;
			expect(output).toEqual({ error: 'E11000 duplicate key', status: 409 });
		});
		it('answers 400 when there is nothing to update', async () => {
			const output = await model.update({ query: { id: data.id } });
			expect(output).toEqual({ error: 'There is nothing to update: data is empty.', status: 400 });
		});
		it('should return an error with no query', async () => {
			const output = await model.update(fixture({ $set: { email: 'me@me.com', name: 'Steve' } }));
			expect(output).toEqual({ error: 'You need a query object to update any model', status: 400 });
		});
	});

	describe('destroy', () => {
		it('should be defined', () => {
			expect(model.destroy).toBeDefined();
			expect(model.destroy).toBeTypeOf('function');
		});

		it('returns the deleted record for a unique-key filter', async () => {
			const output = await model.destroy({ query: { id: data.id } });
			expect(output).toEqual({ data });
		});
		it('returns the deleted records for a list filter', async () => {
			const output = await model.destroy({ query: { id: [data.id] } });
			expect(output).toEqual({ data: [data] });
		});
		it('deletes exactly the records it read, one at most for a unique key', async () => {
			const original = model.db;
			const found: unknown[][] = [];
			const deleteMany = vi.fn(async () => ({ deletedCount: 1 }));
			const collection = {
				...new Mango().collection(),
				find: (...args: unknown[]) => {
					found.push(args);
					return { toArray: async () => [{ _id: 'a1' }] };
				},
				deleteMany
			};
			model.db = { collection: () => collection };
			const output = await model.destroy({ query: { email: 'stve@gmail.com' } });
			model.db = original;
			expect(found[0][1]).toEqual({ projection: { _id: 1 }, limit: 1 });
			expect(deleteMany).toHaveBeenCalledWith({ _id: { $in: ['a1'] } });
			expect(output.error).toBeUndefined();
		});
		it('should return an error with no query clause', async () => {
			const output = await model.destroy(fixture({}));
			expect(output).toEqual({ error: 'You need a query object to delete any model', status: 400 });
		});
	});

	describe('No data/delete error', () => {
		beforeAll(() => {
			model.db = new Mango(true);
		});
		afterAll(() => {
			model.db = new Mango();
		});
		it('should return an error', async () => {
			const output = await model.update({ query: { id: data.id }, $set: { name: 'x' } });
			expect(output).toEqual({ error: 'No matching record was found.', status: 404 });
		});
		it('should return array  as data with a query of an array', async () => {
			const output = await model.destroy({ query: { id: [data.id] } });
			expect(output).toEqual({ error: 'No matching record was found.', status: 404 });
		});
	});
	describe('write errors', () => {
		const withCollection = async (
			overrides: Record<string, unknown>,
			run: () => Promise<unknown>
		) => {
			const original = model.db;
			model.db = { collection: () => ({ ...new Mango().collection(), ...overrides }) };
			try {
				return await run();
			} finally {
				model.db = original;
			}
		};
		const duplicate = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

		it('answers update and destroy database errors with their status', async () => {
			const updated = await withCollection(
				{
					updateOne: async () => {
						throw duplicate;
					}
				},
				() => model.update({ query: { id: data.id }, data: { email: 'b@x.com' } })
			);
			expect(updated).toEqual({ error: 'E11000 duplicate key', status: 409 });
			const destroyed = await withCollection(
				{
					deleteMany: async () => {
						throw new Error('connection lost');
					}
				},
				() => model.destroy({ query: { id: data.id } })
			);
			expect(destroyed).toEqual({ error: 'connection lost' });
		});
		it('sets data with $set, leaving out transient fields', async () => {
			const updateOne = vi.fn(async () => ({ matchedCount: 1 }));
			model.transients = ['confirm'];
			await withCollection({ updateOne }, () =>
				model.update({ query: { id: data.id }, data: { name: 'x', confirm: 'y' } })
			);
			model.transients = [];
			expect(updateOne).toHaveBeenCalledWith(
				{ _id: data.id },
				{ $set: { name: 'x' } },
				{ upsert: undefined }
			);
		});
		it('stops a destroy, deleting nothing, when reading the records fails', async () => {
			const deleteMany = vi.fn();
			const failing = {
				...model,
				transients: [],
				find: vi.fn(async () => ({ error: 'read failed', status: 503 }))
			} as AppModel;
			const original = model.db;
			failing.db = { collection: () => ({ ...new Mango().collection(), deleteMany }) };
			expect(await failing.destroy({ query: { id: data.id } })).toEqual({
				error: 'read failed',
				status: 503
			});
			expect(deleteMany).not.toHaveBeenCalled();
			model.db = original;
		});
	});
});
