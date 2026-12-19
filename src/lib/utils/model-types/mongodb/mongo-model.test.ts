import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AppModel, Model } from "$lib/index.js";
import { mongoDBModel } from "./mongo-model.js";
import { commonModel } from "../common.js";
import { Mango, mongoData as data } from "@testapp/index.js";

let model: AppModel;
describe('mongo-model.js', () => {
	beforeAll(() => {
		const defaultModel: Model = {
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
			uniqueKeys: ['id', 'email'],
		}
		const common = commonModel("User");
		const _model = mongoDBModel(common);
		model = Object.assign({}, _model, defaultModel) as AppModel;
	})

	describe('mongoDBModel', () => {
		it('should be defined', () => {
			expect(mongoDBModel).toBeDefined();
			expect(mongoDBModel).toBeTypeOf('function');
		})
	})

	describe('find', () => {
		it('should be defined', () => {
			expect(model.find).toBeDefined();
			expect(model.find).toBeTypeOf('function');
		})

		it('should return an array of data', async () => {
			const output = await model.find({ query: {} });
			expect(output).toEqual({ recordCount: 1, data: [data] })
		})
		it('should return an array of data wit relaxExclude', async () => {
			const output = await model.find({ query: {}, beeSkipCount: true, relaxExclude: true });
			expect(output).toEqual({ data: [data] })
		})
		it('should return a single object as data', async () => {
			const output = await model.find({ query: { id: data.id } });
			expect(output).toEqual({ data })
		})
	})

	describe('create', () => {
		it('should be defined', () => {
			expect(model.create).toBeDefined();
			expect(model.create).toBeTypeOf('function');
		})

		it('should return valid object for an item', async () => {
			const output = await model.create({ data });
			expect(output).toEqual({ data })
		})
		it('should return valid object for an item array', async () => {
			const output = await model.create({ data: [data, data] });
			expect(output).toEqual({ data: [data] })
		})
		it('should return an error with no result', async () => {
			model.db = new Mango(true);
			const output = await model.create({ data: {} });
			expect(output).toEqual({ error: 'No record was inserted.', status: 500 })
			model.db = new Mango(false);
		})
	})

	describe('update', () => {
		it('should be defined', () => {
			expect(model.update).toBeDefined();
			expect(model.update).toBeTypeOf('function');
		})

		it('should return {data:{}}', async () => {
			const output = await model.update({ query: { id: data.id }, $set: { email: 'me@me.com', name: "Steve" } });
			expect(output).toEqual({ data })
		})
		it('should return {data:{}} for key array', async () => {
			const output = await model.update({ query: { id: [data.id] }, $set: { email: 'me@me.com', name: "Steve" } });
			expect(output).toEqual({ data: [data] })
		})

		it('should return {data:{}} with query', async () => {
			const output = await model.update({ query: { id: data.id }, $unset: { a: '', b: '', c: '' }, $set: { email: 'me@me.com', name: "Steve" } });
			expect(output).toEqual({ data })
		})
		it('re-reads the updated records by id, so changing the filtered field still finds them', async () => {
			const original = model.db;
			const originalFind = model.find;
			const find = vi.fn(async () => ({ data: { id: 'abc', email: 'new@x.com' } }));
			model.db = { collection: () => ({
				find: () => ({ toArray: async () => [{ _id: 'abc' }] }),
				updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
				updateMany: async () => ({ matchedCount: 1, modifiedCount: 1 }),
			}) };
			model.find = find as never;
			try {
				const output = await model.update({ query: { email: 'old@x.com' }, $set: { email: 'new@x.com' } });
				expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: 'abc' } }));
				expect(output).toEqual({ data: { id: 'abc', email: 'new@x.com' } });
			} finally {
				model.db = original;
				model.find = originalFind;
			}
		})
		it('should succeed when a record matched but nothing changed', async () => {
			const db = new Mango(false);
			const collection = db.collection();
			collection.updateOne = () => ({ matchedCount: 1, modifiedCount: 0 }) as never;
			const original = model.db;
			model.db = { collection: () => collection };
			const output = await model.update({ query: { id: data.id }, $set: { name: 'Samson' } });
			model.db = original;
			expect(output.error).toBeUndefined();
		})
		it('should return 409 when the database reports a duplicate key', async () => {
			const original = model.db;
			model.db = { collection: () => ({ insertOne: async () => { throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 }); } }) };
			const output = await model.create({ data: { name: 'x' } });
			model.db = original;
			expect(output).toEqual({ error: 'E11000 duplicate key', status: 409 });
		})
		it('should return an error with no query', async () => {
			const output = await model.update({ $set: { email: 'me@me.com', name: "Steve" } });
			expect(output).toEqual({ error: "You need a query object to update any model", status: 400 })
		})

	})

	describe('destroy', () => {
		it('should be defined', () => {
			expect(model.destroy).toBeDefined();
			expect(model.destroy).toBeTypeOf('function');
		})

		it('should return {data:{}}', async () => {
			const output = await model.destroy({ query: { id: data.id } });
			expect(output).toEqual({ data: { id: data.id } })
		})
		it('should return {data:{}} with query', async () => {
			const output = await model.destroy({ query: { id: data.id } });
			expect(output).toEqual({ data: { id: data.id } })
		})
		it('should return array  as data with query of an array', async () => {
			const output = await model.destroy({ query: { id: [data.id] } });
			expect(output).toEqual({ data: { id: [data.id] } })
		})
		it('should return an error with no query clause', async () => {
			const output = await model.destroy({});
			expect(output).toEqual({ error: "You need a query object to delete any model", status: 400 })
		})
	})

	describe('No data/delete error', () => {
		beforeAll(() => {
			model.db = new Mango(true);
		})
		afterAll(() => {
			model.db = new Mango();
		})
		it('should return an error', async () => {

			const output = await model.update({ query: { id: data.id } });
			expect(output).toEqual({ error: 'No, record was updated.', status: 404 })

		})
		it('should return array  as data with a query of an array', async () => {
			const output = await model.destroy({ query: { id: [data.id] } });
			expect(output).toEqual({ error: 'No, record was deleted', status: 404 })
		})

	})
})