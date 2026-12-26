import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appState } from '$lib/tools/app-state.js';
import { log } from '$lib/tools/logger.js';
import { cleanDataKey, commonModel, getUniqueKeyChecker, removeModelExcludes } from './common.js';
import { mockModules, clearMocks, fixture } from '@testapp/index.js';
import type {
	AppModel,
	CreateOptions,
	DeleteOptions,
	EventBusType,
	RequestAware,
	UpdateOptions
} from '$lib/types.js';

describe('common.js', () => {
	beforeAll(async () => {
		mockModules();
	});

	afterAll(() => {
		clearMocks();
	});

	describe('commonModel', () => {
		it('should be define', () => {
			expect(commonModel).toBeDefined();
			expect(commonModel).toBeTypeOf('function');
		});

		it('should return { data: undefined, recordCount: 0 } for find', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			const find = await model.find({});
			expect(find).toBeDefined();
			expect(find).toEqual({ data: undefined, recordCount: 0 });
		});
		it('should return { data: {} } for create', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			const create = await model.create({} as CreateOptions);
			expect(create).toBeDefined();
			expect(create).toEqual({ data: {} });
		});

		it('should return { data: {} } for update', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			const update = await model.update({} as UpdateOptions);
			expect(update).toBeDefined();
			expect(update).toEqual({ data: {} });
		});

		it('should return { data: undefined } for destroy', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			const destroy = await model.destroy({} as DeleteOptions);
			expect(destroy).toBeDefined();
			expect(destroy).toEqual({ data: undefined });
		});

		it('should resolve publishCreate', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			expect(model.publishCreate).toBeDefined();
			expect(model.publishCreate).toBeTypeOf('function');
			await model.publishCreate({ context: {}, io: {}, db: {} } as unknown as RequestAware, {});
			await model.publishCreate({ context: {}, io: {}, db: {} } as unknown as RequestAware, [{}]);
		});

		it('should resolve publishUpdate', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			expect(model.publishUpdate).toBeDefined();
			expect(model.publishUpdate).toBeTypeOf('function');
			await model.publishUpdate({ context: {}, io: {}, db: {} } as unknown as RequestAware, {});
			await model.publishUpdate({ context: {}, io: {}, db: {} } as unknown as RequestAware, [{}]);
		});

		it('should resolve publishDestroy', async () => {
			const model = commonModel('users', 'people') as AppModel;
			expect(model).toBeDefined();
			expect(model.publishDestroy).toBeDefined();
			expect(model.publishDestroy).toBeTypeOf('function');
			model.publishDestroy({ context: {}, io: {}, db: {} } as unknown as RequestAware, {});
			model.publishDestroy({ context: {}, io: {}, db: {} } as unknown as RequestAware, [{}]);
		});
	});

	describe('a hook that fails', () => {
		const cases = [
			['publishCreate', 'postCreate', 'create'],
			['publishUpdate', 'postUpdate', 'update'],
			['publishDestroy', 'postDestroy', 'destroy']
		] as const;

		it.each(cases)('%s logs what %s throws and still broadcasts', async (publish, hook, verb) => {
			const broadcast = vi.fn();
			const previous = { ...appState() };
			appState({ useBus: () => fixture<EventBusType>({ broadcast }) });
			const logged = vi.spyOn(log, 'error').mockImplementation(() => {});
			const failure = new Error('hook boom');
			const failures = [
				() => Promise.reject(failure),
				() => {
					throw failure;
				}
			];
			try {
				for (const fail of failures) {
					const model = commonModel('users') as AppModel;
					model[hook] = fail;
					const req = { context: {}, io: {} } as unknown as RequestAware;
					await expect(model[publish](req, { id: 1 })).resolves.toBeUndefined();
				}
				expect(logged).toHaveBeenCalledTimes(2);
				expect(logged).toHaveBeenCalledWith(`Users: ${hook} failed:`, failure);
				expect(broadcast).toHaveBeenCalledTimes(2);
				expect(broadcast.mock.calls[0][0]).toEqual({ verb, room: 'users', data: { id: 1 } });
			} finally {
				logged.mockRestore();
				appState({ useBus: previous.useBus });
			}
		});
	});

	describe('removeModelExcludes', () => {
		it('should be defined', () => {
			expect(removeModelExcludes).toBeDefined();
			expect(removeModelExcludes).toBeTypeOf('function');
		});
		it('should remove exclude fields in a single input', () => {
			const model = fixture<AppModel>({
				excludes: ['c', 'd']
			});
			const remove = removeModelExcludes(model);
			const input = { a: 'a', b: 2, c: '45' };
			const output = remove(input);
			expect(output).toEqual({ a: 'a', b: 2 });
		});
		it('should remove exclude fields in an array input', () => {
			const model = fixture<AppModel>({
				excludes: ['c', 'd']
			});
			const remove = removeModelExcludes(model);
			const input = [
				{ a: 'a', b: 2, c: '45' },
				{ b: 10, a: 'c', d: 'd' }
			];
			const output = remove(input);
			expect(output).toEqual([
				{ a: 'a', b: 2 },
				{ b: 10, a: 'c' }
			]);
		});
	});
	describe('getUniqueKeyChecker', () => {
		it('should be defined', () => {
			expect(getUniqueKeyChecker).toBeDefined();
			expect(getUniqueKeyChecker).toBeTypeOf('function');
		});
		it('should check if input contains unique keys or not', () => {
			const model = fixture<AppModel>({
				instanceName: 'User',
				schema: {
					id: 'objectId',
					email: 'string',
					name: 'string'
				},
				uniqueKeys: ['id', 'email']
			});
			const hasKey = getUniqueKeyChecker(model);
			let output = hasKey({ name: 'Samson' });
			expect(output).toBe(false);
			output = hasKey({ email: 'stve@gmail.com' });
			expect(output).toBe(true);
		});
	});
	describe('cleanDataKey', () => {
		it('should define cleanDataKey', () => {
			expect(cleanDataKey).toBeDefined();
		});

		it('should assert cleanDataKey a function', () => {
			expect(cleanDataKey).toBeTypeOf('function');
		});

		it('should return "a" for a> ', () => {
			const query = 'a>';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
		it('should return "a" for a< ', () => {
			const query = 'a<';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
		it('should return "a" for a>= ', () => {
			const query = 'a>=';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
		it('should return "a" for a<= ', () => {
			const query = 'a<=';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
		it('should return "a" for a ', () => {
			const query = 'a';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
		it('should return "a" for a<> ', () => {
			const query = 'a<>';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
		it('should return "a" for a!= ', () => {
			const query = 'a!=';
			const result = cleanDataKey(query);
			expect(result).toBe('a');
		});
	});
});
