import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import union from 'lodash/union.js';
import type { AppModel, Params } from '$lib/types.js';
import { commonModel } from '$lib/utils/model-types/common.js';
import { sqlModel } from '$lib/utils/model-types/sqldb/sql-model.js';
import { mongoDBModel } from '$lib/utils/model-types/mongodb/mongo-model.js';
import { handleDelete, handleGet, handleUpdate } from '$lib/rest/restful.js';
import { v, x } from '$lib/common/valibot.js';
import type { Request, Response } from '$lib/types.js';
import { openStore, storeNames, type TestStore } from './stores.js';

/**
 * The schemas `Route` finds for the route tests below. Route params arrive as strings: on MongoDB
 * the schema turns `/:id` into an ObjectId, and on SQL the string key keeps matching.
 */
const routeSchemas = {
	sql: v.object({ id: v.optional(v.number()), name: v.string(), email: v.string() }),
	mongo: v.object({ id: v.optional(x.objectId()), name: v.string(), email: v.string() })
};
const routeStore: { kind?: TestStore['kind'] } = {};
vi.mock('$lib/utils/model-importer.js', () => ({
	getSchema: () => routeSchemas[routeStore.kind!]
}));
const { components } = await import('$lib/utils/configurer.js');
const { Route, routes } = await import('$lib/rest/route.js');

/**
 * The same cases against every store: the SQL and MongoDB models promise the same interface
 * and behaviour, so any difference here is a parity bug.
 */

const widget = {
	// The REST read guard only allows filtering on declared fields.
	schema: v.object({
		id: v.optional(v.any()),
		name: v.string(),
		email: v.string(),
		age: v.optional(v.number()),
		secret: v.optional(v.string()),
		roleCode: v.optional(v.string())
	}),
	insertKey: 'id',
	uniqueKeys: ['id', 'email'],
	searchPath: ['name'],
	excludes: ['secret'],
	transients: ['confirm']
};

/** Builds a model the way the model loader does: the store's base model, then the definition. */
const buildModel = (store: TestStore, extra: Params = {}): AppModel => {
	const common = commonModel('Widget', 'widgets');
	const parent = store.kind === 'sql' ? sqlModel(common) : mongoDBModel(common);
	return {
		...parent,
		...widget,
		...extra,
		uniqueKeys: union(parent.uniqueKeys, widget.uniqueKeys),
		db: store.db,
		storeType: store.storeType
	} as AppModel;
};

const rows = [
	{ name: 'Alpha Widget', email: 'a@x.com', age: 10, secret: 's', roleCode: 'admin' },
	{ name: 'beta widget', email: 'b@x.com', age: 20, secret: 's', roleCode: 'guest' },
	{ name: 'Gamma 50%_off', email: 'c@x.com', age: 30, secret: 's', roleCode: 'admin' }
];
const names = (data: unknown) => (data as Params[]).map((row) => row.name);

// APPBEE_IT_STORES=redis selects no model store; vitest fails a file without any suite.
describe.skipIf(storeNames.length > 0)('models', () => {
	it.skip('no model store selected in APPBEE_IT_STORES', () => {});
});

describe.each(storeNames)('%s model', (storeName) => {
	let store: TestStore;
	let model: AppModel;

	beforeAll(async () => {
		store = await openStore(storeName);
		model = buildModel(store);
	});
	afterAll(async () => {
		await store?.close();
	});
	beforeEach(async () => {
		await store.reset();
	});

	const seed = async () => {
		const { data, error } = await model.create({ data: rows });
		expect(error).toBeUndefined();
		return data as Params[];
	};

	describe('create', () => {
		it('returns the new record, without excluded fields', async () => {
			const { data } = await model.create({ data: { ...rows[0], confirm: 'dropped' } });
			expect(data).toMatchObject({ name: 'Alpha Widget', email: 'a@x.com', age: 10 });
			expect(data.id).toBeDefined();
			expect(data).not.toHaveProperty('secret');
			expect(data).not.toHaveProperty('confirm');
		});
		it('returns every record of a batch, in order', async () => {
			const data = await seed();
			expect(names(data)).toEqual(rows.map((row) => row.name));
			expect(new Set(data.map((row) => `${row.id}`)).size).toBe(3);
		});
		it('keeps a key the caller supplies', async () => {
			const id = store.kind === 'sql' ? 500 : 'custom-id-500';
			const { data } = await model.create({ data: { ...rows[0], id } });
			expect(data).toMatchObject({ id, email: 'a@x.com' });
			expect((await model.find({ query: { id } })).data).toMatchObject({ name: 'Alpha Widget' });
		});
		it('answers 409 for a duplicate unique value', async () => {
			await seed();
			const output = await model.create({ data: { ...rows[0], name: 'copy' } });
			expect(output.status).toBe(409);
			expect(output.data).toBeUndefined();
		});
	});

	describe('find', () => {
		it('returns one record for a unique key, a list with a count otherwise', async () => {
			const [first] = await seed();
			expect((await model.find({ query: { id: first.id } })).data).toMatchObject({
				email: 'a@x.com'
			});
			expect((await model.find({ query: { email: 'b@x.com' } })).data).toMatchObject({
				name: 'beta widget'
			});
			const list = await model.find({ query: {} });
			expect(names(list.data)).toEqual(rows.map((row) => row.name));
			expect(list.recordCount).toBe(3);
		});
		it('pages and sorts, counting every match', async () => {
			await seed();
			const page = await model.find({ query: {}, limit: 2, orderDirection: 'desc' });
			expect(names(page.data)).toEqual(['Gamma 50%_off', 'beta widget']);
			expect(page.recordCount).toBe(3);
			const next = await model.find({
				query: {},
				limit: 2,
				offset: 2,
				orderBy: 'age',
				orderDirection: 'desc'
			});
			expect(names(next.data)).toEqual(['Alpha Widget']);
		});
		it('searches without regard to case', async () => {
			await seed();
			const found = await model.find({ query: {}, search: 'WIDGET' });
			expect(names(found.data)).toEqual(['Alpha Widget', 'beta widget']);
			expect(found.recordCount).toBe(2);
		});
		it('matches % and _ in a search literally', async () => {
			await seed();
			expect(names((await model.find({ query: {}, search: '50%_' })).data)).toEqual([
				'Gamma 50%_off'
			]);
			expect(names((await model.find({ query: {}, search: 'a_p' })).data)).toEqual([]);
		});
		it('supports comparison operators and ~ (not in), with one value or a list', async () => {
			await seed();
			expect(names((await model.find({ query: { 'age >=': 20 } })).data)).toEqual([
				'beta widget',
				'Gamma 50%_off'
			]);
			expect(names((await model.find({ query: { 'age~': 20 } })).data)).toEqual([
				'Alpha Widget',
				'Gamma 50%_off'
			]);
			expect(names((await model.find({ query: { 'age~': [10, 20] } })).data)).toEqual([
				'Gamma 50%_off'
			]);
		});
		it('keeps a search inside the other filters', async () => {
			await seed();
			const found = await model.find({ query: { age: 10 }, search: 'widget gamma' });
			expect(names(found.data)).toEqual(['Alpha Widget']);
			expect(found.recordCount).toBe(1);
			const both = await model.find({ query: {}, search: 'alpha GAMMA' });
			expect(names(both.data)).toEqual(['Alpha Widget', 'Gamma 50%_off']);
		});
		it('pages 1000 records by default, and all of them with limit 0', async () => {
			const many = Array.from({ length: 1005 }, (_, i) => ({
				name: `bulk ${i}`,
				email: `bulk${i}@x.com`,
				age: i
			}));
			if (store.kind === 'sql') {
				const db = store.db as import('knex').Knex;
				for (let i = 0; i < many.length; i += 250)
					await db('widgets').insert(many.slice(i, i + 250));
			} else {
				await (store.db as import('mongodb').Db).collection('widgets').insertMany(many);
			}
			const page = await model.find({ query: {} });
			expect((page.data as Params[]).length).toBe(1000);
			expect(page.recordCount).toBe(1005);
			expect((await model.find({ query: {}, limit: 0 })).data).toHaveLength(1005);
		});
		it('returns excluded fields with relaxExclude', async () => {
			await seed();
			expect(
				(await model.find({ query: { email: 'a@x.com' }, relaxExclude: true })).data
			).toMatchObject({ secret: 's' });
		});
		it('ignores transient fields in a filter', async () => {
			await seed();
			expect(names((await model.find({ query: { age: 10, confirm: 'x' } })).data)).toEqual([
				'Alpha Widget'
			]);
		});
		it('returns only the listed columns, with the key', async () => {
			await seed();
			const { data } = await model.find({ query: { email: 'a@x.com' }, includes: 'name' });
			expect(Object.keys(data).sort()).toEqual(['id', 'name']);
		});
		it('applies the pipeline to the records and the count', async () => {
			await seed();
			const piped = buildModel(store, { pipeline: store.pipeline });
			const found = await piped.find({ query: {} });
			expect(names(found.data)).toEqual(['Alpha Widget', 'Gamma 50%_off']);
			expect(found.recordCount).toBe(2);
			expect(found.data[0]).not.toHaveProperty('secret');
		});
	});

	describe('update', () => {
		it('returns the record even when the update changes the filtered field', async () => {
			await seed();
			const { data, error } = await model.update({
				query: { email: 'a@x.com' },
				data: { email: 'new@x.com', confirm: 'x' }
			});
			expect(error).toBeUndefined();
			expect(data).toMatchObject({ name: 'Alpha Widget', email: 'new@x.com' });
		});
		it('updates every match of a non-unique filter and returns them', async () => {
			await seed();
			const { data } = await model.update({ query: { 'age >': 15 }, data: { age: 99 } });
			expect(names(data)).toEqual(['beta widget', 'Gamma 50%_off']);
			expect((data as Params[]).every((row) => row.age === 99)).toBe(true);
		});
		it('counts an update to the current values as a match', async () => {
			await seed();
			expect(
				(await model.update({ query: { email: 'a@x.com' }, data: { age: 10 } })).data
			).toMatchObject({ age: 10 });
		});
		it('answers 404 when nothing matches, and inserts with upsert', async () => {
			expect(await model.update({ query: { email: 'z@x.com' }, data: { name: 'Zed' } })).toEqual({
				error: 'No matching record was found.',
				status: 404
			});
			const { data } = await model.update({
				query: { email: 'z@x.com' },
				data: { name: 'Zed', age: 5 },
				upsert: true
			});
			expect(data).toMatchObject({ email: 'z@x.com', name: 'Zed', age: 5 });
			expect((await model.find({ query: { email: 'z@x.com' } })).data).toMatchObject({
				name: 'Zed'
			});
		});
		it('answers 400 when there is nothing to update', async () => {
			await seed();
			expect((await model.update({ query: { email: 'a@x.com' }, data: {} })).status).toBe(400);
		});
		it('takes update operators on MongoDB only', async () => {
			await seed();
			const output = await model.update({
				query: { email: 'a@x.com' },
				$inc: { age: 5 },
				$unset: { roleCode: '' }
			} as never);
			if (store.kind === 'mongo') {
				expect(output.data).toMatchObject({ age: 15 });
				expect(output.data).not.toHaveProperty('roleCode');
			} else {
				expect(output.status).toBe(400);
				expect((await model.find({ query: { email: 'a@x.com' } })).data).toMatchObject({ age: 10 });
			}
		});
		it('answers 409 when the update breaks a unique key', async () => {
			await seed();
			expect(
				(await model.update({ query: { email: 'a@x.com' }, data: { email: 'b@x.com' } })).status
			).toBe(409);
		});
	});

	describe('destroy', () => {
		it('returns the deleted record, then answers 404', async () => {
			await seed();
			const { data } = await model.destroy({ query: { email: 'b@x.com' } });
			expect(data).toMatchObject({ name: 'beta widget' });
			expect(data).not.toHaveProperty('secret');
			expect((await model.find({ query: { email: 'b@x.com' } })).data).toBeUndefined();
			expect((await model.destroy({ query: { email: 'b@x.com' } })).status).toBe(404);
		});
		it('deletes every match of a non-unique filter and returns them', async () => {
			await seed();
			const { data } = await model.destroy({ query: { 'age <': 25 } });
			expect(names(data)).toEqual(['Alpha Widget', 'beta widget']);
			expect((await model.find({ query: {} })).recordCount).toBe(1);
		});
	});

	describe('REST handlers', () => {
		const call = async (
			handler: (req: Request, res: Response) => Promise<unknown>,
			context: Params
		) => {
			const out: { status?: number; body?: Params } = {};
			const res = {
				status(code: number) {
					out.status = code;
					return res;
				},
				json(body: Params) {
					out.body = body;
					return res;
				}
			} as unknown as Response;
			const aware = () => ({ io: null, source: null, context });
			await handler({ context, aware } as unknown as Request, res);
			return out;
		};
		const getModel = () => model;

		it('GET filters, pages and refuses excluded or unknown fields', async () => {
			await seed();
			const page = await call(handleGet(getModel), {
				query: { 'age >': 15 },
				limit: 0,
				orderBy: 'age',
				orderDirection: 'desc'
			});
			expect(page.status).toBe(200);
			expect(names(page.body!.data)).toEqual(['Gamma 50%_off', 'beta widget']);
			expect(page.body!.recordCount).toBe(2);
			expect(page.body!.data[0]).not.toHaveProperty('secret');
			expect((await call(handleGet(getModel), { query: { secret: 's' } })).status).toBe(400);
			expect((await call(handleGet(getModel), { query: { name: { $ne: '' } } })).status).toBe(400);
		});
		it('PUT updates by key and answers 404 for no match', async () => {
			const [first] = await seed();
			const updated = await call(handleUpdate(getModel), {
				params: { id: first.id },
				data: { age: 11 }
			});
			expect(updated).toMatchObject({
				status: 200,
				body: { data: { name: 'Alpha Widget', age: 11 } }
			});
			expect(
				(await call(handleUpdate(getModel), { params: { email: 'none@x.com' }, data: { age: 1 } }))
					.status
			).toBe(404);
		});
		it('DELETE returns the record, then 404, and refuses non-equality filters', async () => {
			const [first] = await seed();
			expect((await call(handleDelete(getModel), { query: { 'age >': 0 } })).status).toBe(400);
			const deleted = await call(handleDelete(getModel), { params: { id: first.id } });
			expect(deleted).toMatchObject({ status: 200, body: { data: { name: 'Alpha Widget' } } });
			expect((await call(handleDelete(getModel), { params: { id: first.id } })).status).toBe(404);
			expect((await model.find({ query: {} })).recordCount).toBe(2);
		});
	});

	describe('default write routes by key', () => {
		type Step = (req: Request, res: Response, next: () => void) => unknown;
		const mount = `/widgets-${storeName}` as const;
		let routeModel: AppModel;

		beforeAll(() => {
			routeStore.kind = store.kind;
			routeModel = buildModel(store, { schema: routeSchemas[store.kind] });
			components.models = { Widget: () => routeModel } as unknown as Models;
			Route('Widget', mount).put('/:id').patch('/:id').destroy('/:id');
		});

		/** Runs the functions `Route` registered for `key` in order, as Express would. */
		const run = async (key: string, context: Params) => {
			const out: { status?: number; body?: Params } = {};
			const res = {
				status(code: number) {
					out.status = code;
					return res;
				},
				json(body: Params) {
					out.body = body;
					return res;
				}
			} as unknown as Response;
			const req = { context, aware: () => ({ context }) } as unknown as Request;
			const route = Object.values(routes).find((next) => next.mountPoint === mount)!;
			const fns = route[`${key.split(' ')[0]} ${mount}/:id`] as unknown as Step[];
			// Some functions call next() without waiting for it: run each in turn instead.
			for (const fn of fns) {
				let called = false;
				await fn(req, res, () => {
					called = true;
				});
				if (!called) break;
			}
			return out;
		};
		/** The first record's key as a path carries it: always a string. */
		const firstKey = async () => `${(await seed())[0].id}`;

		it.each(['put', 'patch'])('%s /:id updates the record', async (method) => {
			const id = await firstKey();
			const out = await run(method, { params: { id }, query: {}, data: { name: 'Renamed' } });
			expect(out).toMatchObject({ status: 200, body: { data: { name: 'Renamed' } } });
			expect(`${out.body!.data.id}`).toBe(id);
		});
		it('delete /:id removes the record, then answers 404', async () => {
			const id = await firstKey();
			const deleted = await run('delete', { params: { id }, query: {} });
			expect(deleted).toMatchObject({ status: 200, body: { data: { name: 'Alpha Widget' } } });
			expect(`${deleted.body!.data.id}`).toBe(id);
			expect((await run('delete', { params: { id }, query: {} })).status).toBe(404);
			expect((await model.find({ query: {} })).recordCount).toBe(2);
		});
	});

	describe.runIf(storeName === 'pg')('dbSchema', () => {
		it("creates, reads, updates and deletes in the model's schema", async () => {
			const scoped = buildModel(store, { dbSchema: 'sales' });
			const created = await scoped.create({ data: rows });
			expect(names(created.data)).toEqual(rows.map((row) => row.name));
			expect((await model.find({ query: {} })).recordCount).toBe(0);
			expect((await scoped.find({ query: {} })).recordCount).toBe(3);
			expect(
				(await scoped.update({ query: { email: 'a@x.com' }, data: { age: 1 } })).data
			).toMatchObject({ age: 1 });
			expect(names((await scoped.destroy({ query: { 'age <': 25 } })).data)).toEqual([
				'Alpha Widget',
				'beta widget'
			]);
		});
	});
});
