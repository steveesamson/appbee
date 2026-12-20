import { describe, expect, it, vi } from 'vitest';
import { handleGet, handleCreate, handleUpdate, handleDelete } from './restful.js';
import type { AppModel, DBAware, PreCreate, Request } from '../types.js';

import { fixture, mockResponse } from '@testapp/index.js';

const publishCreate = vi.fn();
const publishUpdate = vi.fn();
const publishDestroy = vi.fn();
const withModel =
	(error: string = '') =>
	(_req: DBAware) => {
		const key = error ? 'error' : 'data';
		const find = vi.fn(() => ({ [key]: 'find' }));
		const create = vi.fn(() => ({ [key]: 'create' }));
		const update = vi.fn(() => ({ [key]: 'update' }));
		const destroy = vi.fn(() => ({ [key]: 'destroy' }));

		return {
			find,
			create,
			update,
			destroy,
			publishCreate,
			publishUpdate,
			publishDestroy
		} as unknown as AppModel;
	};

describe('restful.js', async () => {
	describe('definition', () => {
		it('should define handleGet', () => {
			expect(handleGet).toBeDefined();
			expect(handleGet).toBeTypeOf('function');
		});
		it('should define handleCreate', () => {
			expect(handleCreate).toBeDefined();
			expect(handleCreate).toBeTypeOf('function');
		});
		it('should define handleUpdate', () => {
			expect(handleUpdate).toBeDefined();
			expect(handleUpdate).toBeTypeOf('function');
		});
		it('should define handleDelete', () => {
			expect(handleDelete).toBeDefined();
			expect(handleDelete).toBeTypeOf('function');
		});
	});

	describe('functional:success', () => {
		it('expects handleGet to succeed', async () => {
			const getModel = withModel();
			const res = mockResponse('data', 'find');
			const req = fixture<Request>({
				context: {}
			});
			const handler = handleGet(getModel);
			await handler(req, res);
		});

		it('expects handleCreate to succeed', async () => {
			const getModel = withModel();
			const res = mockResponse('data', 'create');
			const _aware = { io: null, source: null, context: {} };
			const req = fixture<Request>({
				context: {},
				aware: () => _aware
			});
			const handler = handleCreate(getModel);
			await handler(req, res);
			expect(publishCreate).toHaveBeenCalledWith(_aware, 'create');
		});

		it('expects handleCreate with preCreate to succeed', async () => {
			const getModel = withModel();
			const preCreate = vi.fn();
			const res = mockResponse('data', 'create');

			const _aware = { io: null, source: null, context: {} };
			const req = fixture<Request>({
				context: {},
				aware: () => _aware
			});
			const handler = handleCreate(getModel, preCreate);
			await handler(req, res);
			expect(publishCreate).toHaveBeenCalledWith(_aware, 'create');
		});
		it('expects handleUpdate to succeed', async () => {
			const getModel = withModel();
			const res = mockResponse('data', 'update');

			const _aware = { io: null, source: null, context: {} };
			const req = fixture<Request>({
				context: { params: { id: 1 } },
				aware: () => _aware
			});
			const handler = handleUpdate(getModel);
			await handler(req, res);
			expect(publishUpdate).toHaveBeenCalledWith(_aware, 'update');
		});
		it('expects handleDelete to succeed', async () => {
			const getModel = withModel();
			// The records destroy removed are sent and published.
			const res = mockResponse('data', 'destroy');
			const _aware = { io: null, source: null, context: {} };
			const req = fixture<Request>({
				context: { params: { id: 1 } },
				aware: () => _aware
			});
			const handler = handleDelete(getModel);
			await handler(req, res);
			expect(publishDestroy).toHaveBeenCalledWith(_aware, 'destroy');
		});
	});
	describe('functional:error', () => {
		it('expects handleGet to fail', async () => {
			const getModel = withModel('error');
			const res = mockResponse('error', 'find');
			const req = fixture<Request>({
				context: {}
			});
			const handler = handleGet(getModel);
			await handler(req, res);
		});

		it('expects handleCreate to fail', async () => {
			const getModel = withModel('error');
			const res = mockResponse('error', 'create');
			const req = fixture<Request>({
				context: {}
			});
			const handler = handleCreate(getModel);
			await handler(req, res);
			expect(publishCreate).toHaveBeenCalledTimes(2);
		});

		it('expects handleCreate with preCreate to fail', async () => {
			const getModel = withModel();
			const preCreate = {} as unknown as PreCreate;
			const res = mockResponse('error', 'create');
			const req = fixture<Request>({
				context: {}
			});
			const handler = handleCreate(getModel, preCreate);

			await expect(async () => await handler(req, res)).rejects.toThrow();
		});

		it('expects handleUpdate to fail', async () => {
			const getModel = withModel('error');
			const res = mockResponse('error', 'update');
			const req = fixture<Request>({
				context: { params: { id: 1 } }
			});
			const handler = handleUpdate(getModel);
			await handler(req, res);
			expect(publishUpdate).toHaveBeenCalledOnce();
		});

		it('expects handleDelete to fail', async () => {
			const getModel = withModel('error');
			const res = mockResponse('error', 'destroy');
			const req = fixture<Request>({
				context: { params: { id: 1 } }
			});
			const handler = handleDelete(getModel);
			await handler(req, res);
			expect(publishDestroy).toHaveBeenCalledOnce();
		});
	});

	describe('functional:no match', () => {
		const emptyModel = () =>
			({
				find: vi.fn(async () => ({ data: undefined })),
				update: vi.fn(async () => ({ data: undefined })),
				destroy: vi.fn(async () => ({ data: {} })),
				publishUpdate: vi.fn(),
				publishDestroy: vi.fn()
			}) as unknown as AppModel;
		const capture = () => {
			const out: { status?: number; body?: Record<string, unknown> } = {};
			const res = {
				status(s: number) {
					out.status = s;
					return res;
				},
				json(b: Record<string, unknown>) {
					out.body = b;
					return res;
				}
			};
			return { res: res as never, out };
		};

		it('handleUpdate answers 404 instead of hanging', async () => {
			const { res, out } = capture();
			await handleUpdate(emptyModel)({ context: { params: { id: 9 } } } as unknown as Request, res);
			expect(out.status).toBe(404);
		});

		it('handleDelete passes on the 404 of destroy and publishes nothing', async () => {
			const model = {
				...emptyModel(),
				destroy: vi.fn(async () => ({ error: 'No matching record was found.', status: 404 }))
			} as unknown as AppModel;
			const { res, out } = capture();
			await handleDelete(() => model)(
				{ context: { params: { id: 9 } } } as unknown as Request,
				res
			);
			expect(out).toEqual({ status: 404, body: { error: 'No matching record was found.' } });
			expect(model.find).not.toHaveBeenCalled();
			expect(model.publishDestroy).not.toHaveBeenCalled();
		});

		it('handleDelete answers 404 when a model without a store deletes nothing', async () => {
			const model = {
				...emptyModel(),
				destroy: vi.fn(async () => ({ data: undefined }))
			} as unknown as AppModel;
			const { res, out } = capture();
			await handleDelete(() => model)(
				{ context: { params: { id: 9 } } } as unknown as Request,
				res
			);
			expect(out.status).toBe(404);
			expect(model.publishDestroy).not.toHaveBeenCalled();
		});
	});
	describe('functional:status codes', () => {
		const capture = () => {
			const out: { status?: number; body?: Record<string, unknown> } = {};
			const res = {
				status(s: number) {
					out.status = s;
					return res;
				},
				json(b: Record<string, unknown>) {
					out.body = b;
					return res;
				}
			};
			return { res: res as never, out };
		};
		const failing = (result: Record<string, unknown>) => () =>
			({
				find: vi.fn(async () => result),
				create: vi.fn(async () => result),
				update: vi.fn(async () => result),
				destroy: vi.fn(async () => result)
			}) as unknown as AppModel;

		it('answers 500 for a model error without a status', async () => {
			const { res, out } = capture();
			await handleGet(failing({ error: 'db down' }))(
				{ context: { query: {}, params: {} } } as unknown as Request,
				res
			);
			expect(out.status).toBe(500);
			expect(out.body).toEqual({ error: 'db down' });
		});

		it('passes the model status through on create, update and delete', async () => {
			const dup = failing({ error: 'duplicate', status: 409 });
			const create = capture();
			await handleCreate(dup)({ context: { data: {} } } as unknown as Request, create.res);
			expect(create.out.status).toBe(409);

			const update = capture();
			await handleUpdate(failing({ error: 'bad', status: 400 }))(
				{ context: { params: { id: 1 } } } as unknown as Request,
				update.res
			);
			expect(update.out.status).toBe(400);

			const lookup = capture();
			await handleDelete(failing({ error: 'gone', status: 404 }))(
				{ context: { params: { id: 1 } } } as unknown as Request,
				lookup.res
			);
			expect(lookup.out.status).toBe(404);
			expect(lookup.out.body).toEqual({ error: 'gone' });
		});

		it('never answers an error with 200', async () => {
			const { res, out } = capture();
			await handleCreate(failing({}))({ context: { data: {} } } as unknown as Request, res);
			expect(out.status).toBe(500);
			expect(out.body?.error).toBeTypeOf('string');
		});
	});
	describe('functional:write filters', () => {
		it('refuses update and delete filters with no equality condition, before touching the model', async () => {
			const model = { find: vi.fn(), update: vi.fn(), destroy: vi.fn() };
			const getModel = () => model as unknown as AppModel;
			for (const handler of [handleUpdate, handleDelete]) {
				const out: { status?: number; body?: unknown } = {};
				const res = {
					status(n: number) {
						out.status = n;
						return res;
					},
					json(b: unknown) {
						out.body = b;
						return res;
					}
				};
				await handler(getModel)(
					{ context: { query: { 'id!=': 1 }, params: {} } } as unknown as Request,
					res as never
				);
				expect(out.status).toBe(400);
			}
			expect(model.find).not.toHaveBeenCalled();
			expect(model.update).not.toHaveBeenCalled();
			expect(model.destroy).not.toHaveBeenCalled();
		});
	});
});
