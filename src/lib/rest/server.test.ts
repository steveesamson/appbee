import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Application, Params } from '$lib/types.js';
import { setLogLevel } from '$lib/tools/logger.js';

// Each test describes the app's configuration; the configurer is replaced so the server starts
// from that configuration and a small router instead of loading an app folder.
const state = vi.hoisted(() => ({
	application: {} as Params,
	view: undefined as Params | undefined
}));

vi.mock('../utils/configurer.js', async () => {
	const { Router } = await import('express');
	const components = {
		configuration: {} as Params,
		modules: { controllers: {}, plugins: {} },
		models: {}
	};
	return {
		components,
		configureRestServer: vi.fn(async () => {
			components.configuration = {
				application: state.application,
				view: state.view,
				security: { secret: 'a-test-secret-that-is-long-enough-to-pass' },
				bus: {}
			};
		}),
		configureRestRoutes: vi.fn(async () => {
			const router = Router();
			router.all('/echo', (req, res) => {
				res.json({ method: req.method, protocol: req.protocol, ip: req.ip, body: req.body });
			});
			router.all('/raw', (req, res) => {
				const { rawBody } = req as unknown as { rawBody?: Buffer };
				res.json({ raw: rawBody?.toString('base64') ?? null, body: req.body });
			});
			router.get('/boom', () => {
				throw new Error('database password is hunter2');
			});
			return router;
		}),
		configureRealtimeRoutes: vi.fn()
	};
});

const { createRestServer, closeRestServer } = await import('./server.js');

let base = '';
let app: Application | undefined;

const start = async (application: Params = {}, view?: Params) => {
	state.application = { host: '127.0.0.1', ...application };
	state.view = view;
	app = await createRestServer(base, { port: 0 });
	const address = app.server!.address();
	const port = typeof address === 'object' && address ? address.port : 0;
	return `http://127.0.0.1:${port}`;
};

beforeAll(() => {
	setLogLevel('silent');
	base = mkdtempSync(join(tmpdir(), 'appbee-server-'));
	mkdirSync(join(base, 'public'));
	writeFileSync(join(base, 'public', 'hello.txt'), 'hello from public');
	writeFileSync(join(base, 'secret.txt'), 'not public');
});

afterEach(async () => {
	if (app) await closeRestServer(app);
	app = undefined;
	vi.unstubAllEnvs();
});

afterAll(() => {
	setLogLevel(undefined);
	rmSync(base, { recursive: true, force: true });
});

describe('server.js defaults', () => {
	it('sends no CORS headers when allowedOrigins is not set', async () => {
		const url = await start();
		const res = await fetch(`${url}/echo`, { headers: { Origin: 'http://evil.test' } });
		expect(res.status).toBe(200);
		expect(res.headers.get('access-control-allow-origin')).toBeNull();
	});

	it('ignores X-HTTP-Method-Override unless methodOverride is on', async () => {
		const url = await start();
		const res = await fetch(`${url}/echo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-HTTP-Method-Override': 'DELETE' },
			body: JSON.stringify({ data: { a: 1 } })
		});
		expect(await res.json()).toMatchObject({ method: 'POST', body: { data: { a: 1 } } });
	});

	it('does not trust X-Forwarded-* headers unless trustProxy is set', async () => {
		const url = await start();
		const res = await fetch(`${url}/echo`, {
			headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' }
		});
		const body = await res.json();
		expect(body.protocol).toBe('http');
		expect(body.ip).not.toBe('203.0.113.9');
	});

	it('serves no static files without a view staticDir', async () => {
		const url = await start();
		expect((await fetch(`${url}/secret.txt`)).status).toBe(404);
		expect((await fetch(`${url}/public/hello.txt`)).status).toBe(404);
	});

	it('answers unknown paths with a JSON 404', async () => {
		const url = await start();
		const res = await fetch(`${url}/nowhere`);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: 'Not Found' });
	});

	it('hides server error details outside development', async () => {
		vi.stubEnv('NODE_ENV', 'production');
		const url = await start();
		const res = await fetch(`${url}/boom`);
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: 'Internal Server Error' });
	});

	it('refuses JSON bodies over 1 MiB', async () => {
		const url = await start();
		const res = await fetch(`${url}/echo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'x'.repeat(1024 * 1024 + 1) })
		});
		expect(res.status).toBe(413);
	});

	it('creates an in-memory event bus when there is no bus config', async () => {
		await start();
		const { appState } = await import('../tools/app-state.js');
		const { useBus, useRedis } = appState();
		expect(useBus).toBeTypeOf('function');
		expect(useRedis).toBeUndefined();
	});
});

describe('server.js options', () => {
	it('allows the configured origins only', async () => {
		const url = await start({ allowedOrigins: ['http://app.test'] });
		const allowed = await fetch(`${url}/echo`, { headers: { Origin: 'http://app.test' } });
		expect(allowed.headers.get('access-control-allow-origin')).toBe('http://app.test');
		const other = await fetch(`${url}/echo`, { headers: { Origin: 'http://evil.test' } });
		expect(other.headers.get('access-control-allow-origin')).toBeNull();
	});

	it('answers CORS preflight requests for allowed origins', async () => {
		const url = await start({ allowedOrigins: '*' });
		const res = await fetch(`${url}/echo`, {
			method: 'OPTIONS',
			headers: { Origin: 'http://any.test', 'Access-Control-Request-Method': 'PUT' }
		});
		expect(res.status).toBe(204);
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
		expect(res.headers.get('access-control-allow-methods')).toContain('PUT');
	});

	it('turns POST into the method in X-HTTP-Method-Override with methodOverride: true', async () => {
		const url = await start({ methodOverride: true });
		const res = await fetch(`${url}/echo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-HTTP-Method-Override': 'PUT' },
			body: JSON.stringify({ data: { a: 1 } })
		});
		expect(await res.json()).toMatchObject({ method: 'PUT', body: { data: { a: 1 } } });
	});

	it('reads X-Forwarded-* from a trusted proxy', async () => {
		const url = await start({ trustProxy: 'loopback' });
		const res = await fetch(`${url}/echo`, {
			headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' }
		});
		expect(await res.json()).toMatchObject({ protocol: 'https', ip: '203.0.113.9' });
	});

	it('serves only the configured staticDir', async () => {
		const url = await start({}, { staticDir: 'public' });
		const res = await fetch(`${url}/hello.txt`);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('hello from public');
		expect((await fetch(`${url}/secret.txt`)).status).toBe(404);
	});

	it('refuses a staticDir outside the app before listening', async () => {
		state.application = {};
		state.view = { staticDir: '..' };
		await expect(createRestServer(base, { port: 0 })).rejects.toThrow(/inside the app/);
	});

	describe('rawBody', () => {
		const send = async (init: RequestInit) => {
			const url = await start();
			const { raw, body } = await (await fetch(`${url}/raw`, init)).json();
			return { raw: raw === null ? undefined : Buffer.from(raw, 'base64'), body };
		};

		it('is the JSON as it was sent, which stringifying the parsed body is not', async () => {
			const sent = '{ "amount": 1.0,\n "url": "https:\\/\\/a.test", "name": "\\u00e9é" }';
			const { raw, body } = await send({
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: sent
			});
			expect(raw?.toString()).toBe(sent);
			expect(body).toEqual({ amount: 1, url: 'https://a.test', name: 'éé' });
			expect(JSON.stringify(body)).not.toBe(sent);
		});

		it('keeps bytes that are not text', async () => {
			const bytes = Buffer.from([0x00, 0xff, 0xc3, 0x28]);
			const { raw } = await send({ method: 'PUT', body: bytes });
			expect(raw).toEqual(bytes);
		});

		it('is there for a form, and empty for an empty body', async () => {
			const form = await send({ method: 'POST', body: new URLSearchParams({ a: 'b c' }) });
			expect(form.raw?.toString()).toBe('a=b+c');
			await closeRestServer(app!);
			expect((await send({ method: 'POST' })).raw).toHaveLength(0);
		});

		it('is undefined for uploads and for requests with no body to read', async () => {
			const upload = new FormData();
			upload.append('a', new Blob(['one']), 'a.txt');
			expect((await send({ method: 'POST', body: upload })).raw).toBeUndefined();
			await closeRestServer(app!);
			expect((await send({ method: 'GET' })).raw).toBeUndefined();
		});
	});

	it('applies bodyLimit', async () => {
		const url = await start({ bodyLimit: 64 });
		const res = await fetch(`${url}/echo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'x'.repeat(100) })
		});
		expect(res.status).toBe(413);
	});

	it('applies uploadLimits', async () => {
		const url = await start({ uploadLimits: { files: 1 } });
		const form = new FormData();
		form.append('a', new Blob(['one']), 'a.txt');
		form.append('b', new Blob(['two']), 'b.txt');
		const res = await fetch(`${url}/echo`, { method: 'POST', body: form });
		expect(res.status).toBe(413);
	});

	it('shows server error details when NODE_ENV is development', async () => {
		vi.stubEnv('NODE_ENV', 'development');
		const url = await start();
		const res = await fetch(`${url}/boom`);
		expect(res.status).toBe(500);
		const body = await res.json();
		expect(body.error).toBe('database password is hunter2');
		expect(body.stack).toContain('Error');
	});

	it("uses Socket.IO's default transports when ioTransport is not set", async () => {
		const url = await start();
		const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`);
		expect(res.status).toBe(200);
	});

	it('offers only the configured ioTransport', async () => {
		const url = await start({ ioTransport: ['websocket'] });
		const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`);
		expect(res.status).toBe(400);
	});

	it('listens on the configured host only', async () => {
		await start({ host: '127.0.0.1' });
		expect(app!.server!.address()).toMatchObject({ address: '127.0.0.1' });
	});

	it('listens on all interfaces without a host', async () => {
		state.application = {};
		state.view = undefined;
		app = await createRestServer(base, { port: 0 });
		const address = app.server!.address();
		expect(typeof address === 'object' && address?.address).toMatch(/^(::|0\.0\.0\.0)$/);
	});

	it('rejects when the port is taken', async () => {
		const blocker = createServer();
		await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
		const address = blocker.address();
		const port = typeof address === 'object' && address ? address.port : 0;
		try {
			state.application = { host: '127.0.0.1' };
			state.view = undefined;
			await expect(createRestServer(base, { port })).rejects.toThrow(/EADDRINUSE/);
		} finally {
			await new Promise<void>((resolve) => blocker.close(() => resolve()));
		}
	});
});

describe('closeRestServer', () => {
	it('closes a server without Socket.IO', async () => {
		const plain = express() as unknown as Application;
		const server = plain.listen(0);
		await new Promise((resolve) => server.once('listening', resolve));
		plain.server = server;
		await closeRestServer(plain);
		expect(server.listening).toBe(false);
	});

	it('runs the shutdown tasks when there is no app', async () => {
		const { onShutdown } = await import('../tools/shutdown.js');
		const task = vi.fn();
		onShutdown('test task', task);
		await closeRestServer();
		expect(task).toHaveBeenCalledOnce();
	});
});
