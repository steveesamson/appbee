import { describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { v, x } from '$lib/common/valibot.js';
import type { AppModel, Params, Request, Response } from '../types.js';

// A MongoDB model whose key is an ObjectId. Route params arrive as strings, so the default write
// routes must run them through the schema, as GET does, or `/notes/:id` never matches.
const notes = v.object({ id: x.objectId(), title: v.string() });
vi.mock('../utils/model-importer.js', () => ({ getSchema: () => notes }));

const { components } = await import('../utils/configurer.js');
const { Route, routes } = await import('./route.js');

const hex = '6650c1f2a1b2c3d4e5f60718';
const update = vi.fn(async () => ({ data: { id: hex, title: 'renamed' } }));
const destroy = vi.fn(async () => ({ data: { id: hex, title: 'gone' } }));
const create = vi.fn(async () => ({ data: { id: hex, title: 'new' } }));
const publishCreate = vi.fn();
const publishUpdate = vi.fn();
const publishDestroy = vi.fn();
const model = {
	create,
	update,
	destroy,
	publishCreate,
	publishUpdate,
	publishDestroy
} as unknown as AppModel;
components.models = { Notes: () => model } as unknown as Models;

Route('Notes', '/notes').post('/').put('/:id').patch('/:id').destroy('/:id');
const chain = (key: string) =>
	Object.values(routes).find((route) => route.mountPoint === '/notes')![key] as ((
		req: Request,
		res: Response,
		next: () => void
	) => unknown)[];

/** Runs a registered route's functions in order, as Express would, and returns the answer. */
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
	const req = { context } as unknown as Request;
	// As restRouter does: publish* sees the context as it is after validation.
	req.aware = () => ({ context: req.context });
	const fns = chain(key);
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

describe('default write routes on a MongoDB model', () => {
	it.each(['put', 'patch'])('%s /notes/:id filters on the ObjectId, not the string', async (m) => {
		update.mockClear();
		const out = await run(`${m} /notes/:id`, {
			params: { id: hex },
			query: {},
			data: { title: 'renamed' }
		});
		expect(out.status).toBe(200);
		const [{ query }] = update.mock.calls[0] as unknown as [{ query: Params }];
		expect(query.id).toBeInstanceOf(ObjectId);
		expect(`${query.id}`).toBe(hex);
	});

	it('delete /notes/:id filters on the ObjectId, not the string', async () => {
		const out = await run('delete /notes/:id', { params: { id: hex }, query: {} });
		expect(out.status).toBe(200);
		const [{ query }] = destroy.mock.calls[0] as unknown as [{ query: Params }];
		expect(query.id).toBeInstanceOf(ObjectId);
	});
});

describe('default write routes in a multi-tenant app', () => {
	// The tenant is set from the verified token and is not in the schema: validation must keep it,
	// or publish* has no tenant to broadcast to and the change reaches nobody.
	const tenantOf = (publish: ReturnType<typeof vi.fn>) =>
		(publish.mock.calls.at(-1) as unknown as [{ context: Params }])[0].context.tenant;

	it('post keeps the tenant for publishCreate', async () => {
		const out = await run('post /notes', { tenant: 'acme', data: { title: 'new' } });
		expect(out.status).toBe(201);
		expect(tenantOf(publishCreate)).toBe('acme');
	});

	it.each(['put', 'patch'])('%s keeps the tenant for publishUpdate', async (m) => {
		await run(`${m} /notes/:id`, {
			tenant: 'acme',
			params: { id: hex },
			query: {},
			data: { title: 'renamed' }
		});
		expect(tenantOf(publishUpdate)).toBe('acme');
	});

	it('delete keeps the tenant for publishDestroy', async () => {
		await run('delete /notes/:id', { tenant: 'acme', params: { id: hex }, query: {} });
		expect(tenantOf(publishDestroy)).toBe('acme');
	});
});
