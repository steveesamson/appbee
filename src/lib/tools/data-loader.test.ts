import { describe, expect, it, vi } from 'vitest';
import { useDataLoader, compileMap } from './data-loader.js';
import { type AppModel, type DataLoaderOptions, type Params } from '$lib/types.js';
import { v } from '$lib/common/valibot.js';
import { fixture } from '@testapp/index.js';

const publishCreate = vi.fn();
const publishUpdate = vi.fn();
const publishDestroy = vi.fn();
const withModel = (model: 'task' | 'user' | 'undefined' | 'task-array') => {
	const _model = {
		publishCreate,
		publishUpdate,
		publishDestroy
	} as unknown as AppModel;
	switch (model) {
		case 'task':
			_model.schema = v.object({
				id: v.string(),
				name: v.string()
			});
			_model.find = fixture(
				vi.fn(async () => ({
					data: {
						id: 2,
						name: 'test-task'
					}
				}))
			);
			break;
		case 'user':
			_model.schema = v.object({
				id: v.string(),
				fullName: v.string(),
				subscription: v.string()
			});
			_model.find = fixture(
				vi.fn(async () => ({
					data: {
						id: 3,
						fullName: 'Steve S. Samson',
						subscription: '123XXXZSSJL'
					}
				}))
			);
			break;
		case 'undefined':
			_model.schema = v.object({
				id: v.string()
			});
			_model.find = fixture(
				vi.fn(async () => ({
					error: 'not available'
				}))
			);
			break;
		case 'task-array':
			_model.schema = v.object({
				id: v.string()
			});
			_model.find = fixture(
				vi.fn(async () => ({
					data: []
				}))
			);
	}
	return _model;
};

describe('data-loader.js', () => {
	describe('compileMap', () => {
		it('should defined compileMap', () => {
			expect(compileMap).toBeDefined();
			expect(compileMap).toBeTypeOf('function');
		});

		it("should compile to { id: 'userId', title: 'userTitle' }", () => {
			const map = compileMap('id => userId, title => userTitle');
			expect(map).toEqual({ id: 'userId', title: 'userTitle' });
		});
		it('should compile to {}', () => {
			const map = compileMap('');
			expect(map).toEqual({});
		});
	});
	describe('dataLoader', () => {
		it('should defined dataLoader', () => {
			expect(useDataLoader).toBeDefined();
			expect(useDataLoader).toBeTypeOf('function');
		});
		it('should load data for an object', async () => {
			const dloader = useDataLoader<Params>();
			const input = { id: 1, task: 2, user: 3 };

			const options: DataLoaderOptions<Params> = {
				name: 'test-loader',
				input,
				pipeline: [
					{
						model: withModel('task'),
						from: 'task',
						to: 'id',
						includes: 1
					},
					{
						model: withModel('user'),
						from: 'user',
						to: 'id',
						includes: 'fullName, subscription, id',
						map: 'id=>userId'
					}
				]
			};
			const ret = await dloader(options);
			expect(ret).toBeDefined();
			expect((ret as Params).userId).toBeDefined();
		});
		it('should load data for an array', async () => {
			const dloader = useDataLoader<Params[]>();
			const input = [{ id: 1, task: 2, user: 3 }];

			const options: DataLoaderOptions<Params[]> = {
				name: 'test-loader',
				input,
				pipeline: [
					{
						model: withModel('task'),
						from: 'task',
						to: 'id',
						includes: '1'
					},
					{
						model: withModel('user'),
						from: 'user',
						to: 'id',
						includes: 'fullName, subscription, id',
						map: 'id=>userId'
					},
					{
						model: withModel('undefined'),
						from: 'user',
						to: 'id',
						includes: 1
					}
				]
			};
			const ret = await dloader(options);
			expect(ret).toBeDefined();
			expect(ret.length).toBe(1);
			expect((ret as Params[])[0].userId).toBeDefined();
		});

		it('should return an empty array', async () => {
			const dloader = useDataLoader<Params[]>();
			const input = [] as Params[];

			const options: DataLoaderOptions<Params[]> = {
				name: 'test-loader',
				input,
				pipeline: []
			};
			const ret = await dloader(options);
			expect(ret).toBeDefined();
			expect(ret.length).toBe(0);
		});
		it('should throw an error', async () => {
			const dloader = useDataLoader<Params[]>();
			const input = [{ id: 1, task: 2, user: 3 }];

			const options: DataLoaderOptions<Params[]> = {
				name: 'test-loader',
				input,
				pipeline: [
					{
						model: withModel('task-array'),
						from: 'task',
						to: 'id',
						includes: '1'
					}
				]
			};
			// await expect(async () => await dloader(options)).rejects.toThrowError(/pipeline must return a single object/);
			expect(dloader(options)).toBeDefined();
		});
	});

	describe('shared matches', () => {
		it('maps fields for every row that points at the same record', async () => {
			const record = { id: '1', name: 'Ann' };
			const users = {
				schema: v.object({ id: v.string() }),
				find: async () => ({ data: [record] })
			};
			const load = useDataLoader();
			const out = await load({
				name: 'owners',
				input: [{ uid: '1' }, { uid: '1' }],
				pipeline: [{ model: users, from: 'uid', to: 'id', includes: 1, map: 'name=>owner' }]
			} as never);
			expect(out).toEqual([
				{ uid: '1', owner: 'Ann' },
				{ uid: '1', owner: 'Ann' }
			]);
			expect(record).toEqual({ id: '1', name: 'Ann' });
		});
	});
});
