import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, RequestHandler, Response } from '$lib/types.js';
import { asyncHandler } from './async-handler.js';
import { jsonErrorHandler } from './error-handler.js';

const startApp = (showDetails: boolean) =>
	new Promise<{ server: Server; url: string }>((resolve) => {
		const app = express();
		const wrap = (first: RequestHandler, ...rest: RequestHandler[]) =>
			[asyncHandler(first), ...rest.map(asyncHandler)] as const;

		app.get(
			'/rejects',
			...wrap(async () => {
				throw new Error('database exploded');
			})
		);
		app.get(
			'/rejects-400',
			...wrap(async () => {
				throw Object.assign(new Error('Bad input'), { status: 400 });
			})
		);
		app.get(
			'/policy-rejects',
			...wrap(
				async (_req: Request, _res: Response, next?: NextFunction) => {
					await Promise.resolve();
					next?.();
				},
				async () => {
					await Promise.resolve();
					throw new Error('late failure');
				}
			)
		);
		app.get(
			'/ok',
			...wrap(async (_req: Request, res: Response) => {
				res.status(200).json({ data: 1 });
			})
		);
		app.use(jsonErrorHandler(showDetails));

		const server = app.listen(0, '127.0.0.1', () => {
			const { port } = server.address() as AddressInfo;
			resolve({ server, url: `http://127.0.0.1:${port}` });
		});
	});

describe('async error handling', () => {
	let prod: { server: Server; url: string };
	let dev: { server: Server; url: string };
	const unhandled = vi.fn();

	beforeAll(async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		process.on('unhandledRejection', unhandled);
		prod = await startApp(false);
		dev = await startApp(true);
	});
	afterAll(() => {
		process.off('unhandledRejection', unhandled);
		prod.server.close();
		dev.server.close();
	});

	it('answers 500 with a generic message when an async handler rejects', async () => {
		const res = await fetch(`${prod.url}/rejects`, { signal: AbortSignal.timeout(2000) });
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: 'Internal Server Error' });
		expect(unhandled).not.toHaveBeenCalled();
	});

	it('keeps the status and message of client errors', async () => {
		const res = await fetch(`${prod.url}/rejects-400`, { signal: AbortSignal.timeout(2000) });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: 'Bad input' });
	});

	it('catches a rejection after earlier async handlers called next', async () => {
		const res = await fetch(`${prod.url}/policy-rejects`, { signal: AbortSignal.timeout(2000) });
		expect(res.status).toBe(500);
	});

	it('leaves successful handlers alone', async () => {
		const res = await fetch(`${prod.url}/ok`, { signal: AbortSignal.timeout(2000) });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: 1 });
	});

	it('shows the message and stack in development', async () => {
		const res = await fetch(`${dev.url}/rejects`, { signal: AbortSignal.timeout(2000) });
		const body = await res.json();
		expect(res.status).toBe(500);
		expect(body.error).toBe('database exploded');
		expect(body.stack).toContain('database exploded');
	});

	it('forwards synchronous throws too', () => {
		const next = vi.fn();
		asyncHandler(() => {
			throw new Error('sync');
		})({} as never, {} as never, next);
		expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'sync' }));
	});
});
