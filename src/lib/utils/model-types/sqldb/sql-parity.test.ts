import { describe, it, expect, vi } from 'vitest';
import knex from 'knex';
import type { AppModel, Params } from '#lib/types.js';
import { commonModel } from '../common.js';
import { sqlModel } from './sql-model.js';
import { getRowCounter, getSQLFinalizer, prepWhere, toSqlProjection } from './sql-common.js';

// Real knex compiles the SQL (no database needed), so these tests read the statements themselves.
const pg = knex({ client: 'pg' });

const context = (extra: Params = {}) =>
	({
		db: pg,
		collection: 'users',
		insertKey: 'id',
		orderBy: '',
		searchPath: ['name'],
		transients: ['confirm'],
		storeType: 'pg',
		...extra
	}) as unknown as AppModel;
const sql = (options: Params, extra: Params = {}) => prepWhere(context(extra), options).toString();

describe('SQL find, aligned with MongoDB', () => {
	it("selects the listed columns of the model's table, always with the key", () => {
		expect(sql({ includes: 'name, email', query: {} })).toContain(
			'select "users"."id", "users"."name", "users"."email" from "users"'
		);
		expect(toSqlProjection('roles.name,*', 'users')).toEqual(['roles.name', 'users.*']);
	});
	it("selects table.* by default, so a joined table's id cannot replace the record's", () => {
		expect(sql({ query: {} })).toContain('select "users".* from "users"');
		expect(sql({ includes: 1, query: {} })).toContain('select "users".* from "users"');
	});
	it('treats a single value after ~ as a list of one', () => {
		expect(sql({ query: { 'age~': 5 } })).toContain('where "users"."age" not in (5)');
	});
	it('leaves transient fields out of the filter', () => {
		expect(sql({ query: { confirm: 'x', name: 'a' } })).toContain(
			`where "users"."name" = 'a' order`
		);
	});
	it('pages 1000 records by default, and none with limit 0', () => {
		expect(sql({ query: {} })).toMatch(/limit 1000$/);
		expect(sql({ query: {}, limit: 0 })).not.toContain('limit');
	});
	it('sorts by the key in the requested direction, and qualifies sort columns', () => {
		expect(sql({ query: {}, orderDirection: 'desc' }, { insertKey: 'code' })).toContain(
			'order by "users"."code" DESC'
		);
		expect(sql({ query: {}, orderBy: 'name' })).toContain('order by "users"."name" ASC');
		expect(sql({ query: {}, orderBy: 'roles.name' })).toContain('order by "roles"."name" ASC');
	});
	it('searches without case and matches % and _ literally', () => {
		expect(sql({ query: {}, search: '50%_Off' })).toContain(
			`where ("users"."name" ILIKE '%50!%!_Off%' ESCAPE '!')`
		);
	});
	it('runs the pipeline hook on the find query', () => {
		const pipeline = (q: Params) =>
			q.join('roles', 'roles.id', 'users.roleId').where('roles.active', true);
		const out = sql({ query: {} }, { pipeline });
		expect(out).toContain('inner join "roles" on "roles"."id" = "users"."roleId"');
		expect(out).toContain('"roles"."active" = true');
	});
	it('counts on the key alone, whatever the pipeline selects', () => {
		const sub = pg('users').join('roles', 'roles.id', 'users.roleId').select('roles.name as role');
		expect(getRowCounter(context())(sub).toString()).toBe(
			'select count("sub"."id") as "recordCount" from (select "users"."id" from "users" inner join "roles" on "roles"."id" = "users"."roleId") as "sub" limit 1'
		);
	});
	it('returns the record count as a number, as Postgres sends it as a string', async () => {
		const chain: Params = new Proxy(
			{},
			{
				get: (_target, prop) =>
					prop === 'then'
						? undefined
						: () => (prop === 'first' ? Promise.resolve({ recordCount: '3' }) : chain)
			}
		);
		const ctx = {
			...context(),
			db: () => chain,
			uniqueKeys: ['id'],
			excludes: [],
			resolveResult: async (rows: unknown) => rows
		} as unknown as AppModel;
		expect(await getSQLFinalizer(ctx)({ query: {}, includeMap: {} }, Promise.resolve([]))).toEqual({
			data: [],
			recordCount: 3
		});
	});
	it('runs the pipeline hook on the count query too', async () => {
		const chain: Params = new Proxy(
			{},
			{
				get: (_target, prop) =>
					prop === 'then'
						? undefined
						: (...args: unknown[]) => {
								if (prop === 'first') return Promise.resolve({ recordCount: 1 });
								if (prop === 'where' && typeof args[0] === 'function')
									(args[0] as () => void).call(chain);
								return chain;
							}
			}
		);
		const pipeline = vi.fn();
		const ctx = {
			...context(),
			db: () => chain,
			uniqueKeys: ['id'],
			excludes: [],
			pipeline,
			resolveResult: async (rows: unknown) => rows
		} as unknown as AppModel;
		await getSQLFinalizer(ctx)({ query: {}, includeMap: {} }, Promise.resolve([]));
		// The Proxy confuses deep equality, so compare by identity.
		expect(pipeline).toHaveBeenCalledOnce();
		expect(pipeline.mock.calls[0][0] === chain).toBe(true);
	});
});

/** A stand-in knex that records every call and answers select/insert with canned rows. */
const fakeDb = (
	answers: {
		select?: Params[];
		insert?: (rows: unknown) => unknown[];
		fail?: { method: string; error: unknown };
	} = {}
) => {
	const calls: { table: string; method: string; args: unknown[] }[] = [];
	const builder = (table: string) => {
		const chain: Params = new Proxy(
			{},
			{
				get: (_target, prop) =>
					prop === 'then'
						? undefined
						: (...args: unknown[]) => {
								calls.push({ table, method: String(prop), args });
								if (answers.fail?.method === prop) return Promise.reject(answers.fail.error);
								if (prop === 'select') return Promise.resolve(answers.select ?? []);
								if (prop === 'insert')
									return Promise.resolve(answers.insert ? answers.insert(args[0]) : []);
								if (prop === 'update' || prop === 'del') return Promise.resolve(1);
								return chain;
							}
			}
		);
		return chain;
	};
	const transaction = vi.fn(async (work: (trx: unknown) => unknown) => work(builder));
	return { db: Object.assign(builder, { transaction }), calls, transaction };
};

const makeModel = (db: unknown, extra: Params = {}) => {
	const find = vi.fn(async (options: Params) => ({ data: options.query }));
	const create = vi.fn();
	const model = {
		...sqlModel(commonModel('User')),
		db,
		storeType: 'mysql',
		uniqueKeys: ['id', 'email'],
		transients: [],
		find,
		...extra
	} as unknown as AppModel;
	return { model, find, create };
};

describe('SQL create', () => {
	it('reads the keys out of the row objects knex 3 returns on Postgres', async () => {
		const { db } = fakeDb({ insert: () => [{ id: 4 }, { id: 5 }] });
		const { model, find } = makeModel(db, { storeType: 'pg' });
		await model.create({ data: [{ name: 'a' }, { name: 'b' }] });
		expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: [4, 5] }, limit: 2 }));
	});
	it('inserts a batch row by row in one transaction on MySQL, to get every key', async () => {
		let next = 10;
		const { db, transaction, calls } = fakeDb({ insert: () => [next++] });
		const { model, find } = makeModel(db);
		await model.create({ data: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] });
		expect(transaction).toHaveBeenCalledOnce();
		expect(calls.filter((c) => c.method === 'insert')).toHaveLength(3);
		expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: [10, 11, 12] } }));
	});
	it('uses the keys the caller supplied', async () => {
		const { db, transaction } = fakeDb({ insert: () => [0] });
		const { model, find } = makeModel(db);
		await model.create({
			data: [
				{ id: 'u1', name: 'a' },
				{ id: 'u2', name: 'b' }
			]
		});
		expect(transaction).not.toHaveBeenCalled();
		expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: ['u1', 'u2'] } }));
	});
	it("inserts into the model's schema", async () => {
		const { db, calls } = fakeDb({ insert: () => [1] });
		const { model } = makeModel(db, { dbSchema: 'sales' });
		await model.create({ data: { name: 'a' } });
		expect(calls).toContainEqual({ table: 'user', method: 'withSchema', args: ['sales'] });
	});
});

describe('SQL update', () => {
	it('refuses Mongo update operators', async () => {
		const { model } = makeModel(fakeDb().db);
		const output = await model.update({ query: { id: 1 }, $inc: { n: 1 } } as never);
		expect(output).toEqual({
			error: 'SQL models do not support update operators ($inc): put the new values in data.',
			status: 400
		});
	});
	it('answers 400 when there is nothing to update', async () => {
		const { model } = makeModel(fakeDb().db);
		expect(await model.update({ query: { id: 1 }, data: {} })).toEqual({
			error: 'There is nothing to update: data is empty.',
			status: 400
		});
	});
	it('updates one row at most for a unique-key filter', async () => {
		const { db, calls } = fakeDb({ select: [{ id: 3 }] });
		const { model, find } = makeModel(db);
		await model.update({ query: { email: 'a@x.com' }, data: { name: 'b' } });
		expect(calls.some((c) => c.method === 'limit' && c.args[0] === 1)).toBe(true);
		expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: 3 } }));
	});
	it("with upsert, inserts the filter's equality fields plus data when nothing matches", async () => {
		const { model } = makeModel(fakeDb({ select: [] }).db);
		const create = vi.fn(async () => ({ data: { id: 9 } }));
		model.create = create as never;
		const output = await model.update({
			query: { email: 'a@x.com', 'age >': 3, tags: ['x'] },
			data: { name: 'b' },
			upsert: true
		});
		expect(create).toHaveBeenCalledWith({
			data: { email: 'a@x.com', name: 'b' },
			includes: undefined
		});
		expect(output).toEqual({ data: { id: 9 } });
	});
	it('answers 404 without upsert when nothing matches', async () => {
		const { model } = makeModel(fakeDb({ select: [] }).db);
		expect(await model.update({ query: { id: 1 }, data: { name: 'b' } })).toEqual({
			error: 'No matching record was found.',
			status: 404
		});
	});
});

describe('SQL destroy', () => {
	it('returns the records it deleted, and deletes exactly those', async () => {
		const { db, calls } = fakeDb({ select: [{ id: 1 }, { id: 2 }] });
		const { model, find } = makeModel(db);
		const output = await model.destroy({ query: { 'age >': 3 } });
		expect(find).toHaveBeenCalledWith(expect.objectContaining({ query: { id: [1, 2] }, limit: 2 }));
		expect(output).toEqual({ data: { id: [1, 2] } });
		const deleteCall = calls.findIndex((c) => c.method === 'del');
		expect(calls[deleteCall - 1]).toEqual({
			table: 'user',
			method: 'whereIn',
			args: ['id', [1, 2]]
		});
	});
	it('answers 404 and deletes nothing when nothing matches', async () => {
		const { db, calls } = fakeDb({ select: [] });
		const { model } = makeModel(db);
		expect(await model.destroy({ query: { id: 1 } })).toEqual({
			error: 'No matching record was found.',
			status: 404
		});
		expect(calls.some((c) => c.method === 'del')).toBe(false);
	});
});

describe('SQL write errors', () => {
	const duplicate = Object.assign(new Error('duplicate key value violates unique constraint'), {
		code: '23505'
	});
	const foreignKey = Object.assign(new Error('violates foreign key constraint'), { code: '23503' });

	it('answers create, update and destroy database errors with their status', async () => {
		expect(
			(
				await makeModel(fakeDb({ fail: { method: 'insert', error: duplicate } }).db).model.create({
					data: { name: 'a' }
				})
			).status
		).toBe(409);
		expect(
			(
				await makeModel(
					fakeDb({ select: [{ id: 1 }], fail: { method: 'update', error: duplicate } }).db
				).model.update({ query: { id: 1 }, data: { name: 'a' } })
			).status
		).toBe(409);
		expect(
			(
				await makeModel(
					fakeDb({ select: [{ id: 1 }], fail: { method: 'del', error: foreignKey } }).db
				).model.destroy({ query: { id: 1 } })
			).status
		).toBe(400);
	});
	it('answers 500 for an unknown failure while finding the rows to change', async () => {
		const output = await makeModel(
			fakeDb({ fail: { method: 'select', error: new Error('connection lost') } }).db
		).model.destroy({ query: { id: 1 } });
		expect(output).toEqual({ error: 'connection lost' });
	});
	it('stops a destroy, deleting nothing, when reading the records fails', async () => {
		const { db, calls } = fakeDb({ select: [{ id: 1 }] });
		const { model } = makeModel(db, {
			find: vi.fn(async () => ({ error: 'read failed', status: 503 }))
		});
		expect(await model.destroy({ query: { id: 1 } })).toEqual({
			error: 'read failed',
			status: 503
		});
		expect(calls.some((c) => c.method === 'del')).toBe(false);
	});
});
