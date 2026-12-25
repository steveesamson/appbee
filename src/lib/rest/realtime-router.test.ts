import { describe, expect, it } from 'vitest';
import type { IORequest, IORoutes, Params, Request } from '$lib/types.js';
import ioRouter from './realtime-router.js';

const send = async (method: string, req: Params) => {
	const seen: { body?: unknown; query?: unknown; params?: unknown } = {};
	const handler = (r: Request) => {
		const raw = r as unknown as Params;
		Object.assign(seen, { body: raw.body, query: raw.query, params: raw.params });
	};
	const route = { '/posts/:id?': handler };
	const ioRoutes = { get: route, post: route, put: route, patch: route, delete: route };
	await ioRouter({
		req,
		method,
		cb: () => {},
		socket: {},
		ioRoutes: ioRoutes as unknown as IORoutes
	} as unknown as IORequest);
	return seen;
};

describe('realtime-router.js', () => {
	it("hands a post the message's body as the request body", async () => {
		const seen = await send('post', { path: '/posts', body: { data: { title: 'Hello' } } });
		expect(seen.body).toEqual({ data: { title: 'Hello' } });
	});

	it('does the same for put and patch, with the path params and query string', async () => {
		for (const method of ['put', 'patch']) {
			const seen = await send(method, {
				path: '/posts/12?tag=news',
				body: { data: { title: 'Hi' } }
			});
			expect(seen.body).toEqual({ data: { title: 'Hi' } });
			expect(seen.params).toEqual({ id: '12' });
			expect(seen.query).toEqual({ tag: 'news' });
		}
	});

	it('takes the body from body only, not from data', async () => {
		const seen = await send('post', { path: '/posts', data: { data: { title: 'Hello' } } });
		expect(seen.body).toBeUndefined();
	});

	it('gives get and delete no body', async () => {
		for (const method of ['get', 'delete']) {
			const { body } = await send(method, { path: '/posts/12', body: { data: { title: 'Hi' } } });
			expect(body).toBeUndefined();
		}
	});
});
