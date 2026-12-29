/**
 * Regression tests for the critical findings of the December 2026 audit: each test pins
 * down one hole so it can't quietly reopen.
 */
import { EventEmitter } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import fs from 'fs-extra';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AppModel, GetContext, Params, Request, Response } from '$lib/types.js';
import { appState } from '$lib/tools/app-state.js';
import { hasConditions } from '$lib/utils/model-types/common.js';
import { sqlModel } from '$lib/utils/model-types/sqldb/sql-model.js';
import { mongoDBModel } from '$lib/utils/model-types/mongodb/mongo-model.js';
import { prepWhere as mongoPrepWhere } from '$lib/utils/model-types/mongodb/mongo-common.js';
import { useSchema } from '$lib/utils/valibot/schema.js';
import { guardRead, MAX_READ_LIMIT } from '$lib/utils/valibot/read-guard.js';
import { v } from '$lib/common/valibot.js';
import multiTenancy from '$lib/rest/multi-tenancy.js';
import restRouter from '$lib/rest/rest-router.js';
import useChunkDecoder from '$lib/rest/chunk-decoder.js';
import registerRealtimePolicies from '$lib/utils/register-realtime-policies.js';
import { useUnlink, isInside } from '$lib/tools/use-unlink.js';
import { useHash, useToken } from '$lib/tools/security.js';
import { broadcast } from '$lib/utils/model-types/index.js';
import { joinVerifiedRooms } from '$lib/utils/configurer.js';

const capture = () => {
	const out: { status?: number; body?: Params } = {};
	const res = {
		status(s: number) {
			out.status = s;
			return res;
		},
		json(b: Params) {
			out.body = b;
			return res;
		}
	} as unknown as Response;
	return { res, out };
};

const setEnv = (env: Params, extra: Params = {}) =>
	appState({ env: env as never, ...extra } as never);

describe('1. update/delete refuse an empty filter', () => {
	it('hasConditions needs at least one defined value', () => {
		expect(hasConditions(undefined)).toBe(false);
		expect(hasConditions({})).toBe(false);
		expect(hasConditions({ id: undefined })).toBe(false);
		expect(hasConditions({ id: 0 })).toBe(true);
	});

	it('SQL and Mongo models never reach the database with {}', async () => {
		const db = vi.fn(() => {
			throw new Error('database must not be called');
		});
		const sql = sqlModel({ instanceName: 'Posts', collection: 'posts', db } as unknown as AppModel);
		expect(await sql.update({ query: {}, data: { a: 1 } })).toEqual({
			error: 'You need a query object to update any model',
			status: 400
		});
		expect(await sql.destroy({ query: {} })).toEqual({
			error: 'You need a query object to delete any model',
			status: 400
		});

		const mongo = mongoDBModel({
			instanceName: 'Posts',
			collection: 'posts',
			db: { collection: db }
		} as unknown as AppModel);
		expect(await mongo.update({ query: {}, data: { a: 1 } })).toEqual({
			error: 'You need a query object to update any model',
			status: 400
		});
		expect(await mongo.destroy({ query: {} })).toEqual({
			error: 'You need a query object to delete any model',
			status: 400
		});
		expect(db).not.toHaveBeenCalled();
	});

	it('update and delete schemas reject empty params and query', () => {
		const { updateSchema, deleteSchema } = useSchema(
			v.object({ id: v.number(), name: v.string() }) as never
		);
		expect(v.safeParse(deleteSchema, { params: {}, query: {} }).success).toBe(false);
		expect(v.safeParse(updateSchema, { params: {}, query: {}, data: { name: 'x' } }).success).toBe(
			false
		);
		expect(v.safeParse(deleteSchema, { params: { id: 1 }, query: {} }).success).toBe(true);
	});
});

describe('2. the tenant only comes from a verified token', () => {
	beforeEach(() => setEnv({ isMultitenant: true, SECRET: 's' }));

	it('ignores a tenant sent in the request body', async () => {
		const { res, out } = capture();
		const next = vi.fn();
		const req = {
			method: 'POST',
			body: { tenant: 'victim', data: {} },
			params: {},
			query: {},
			headers: {}
		};
		restRouter()(req as never, res as never, next);
		await vi.waitFor(() => expect(out.status).toBe(401));
		expect(next).not.toHaveBeenCalled();
	});

	it('refuses a tenant that has no data source', () => {
		const { res, out } = capture();
		const next = vi.fn();
		multiTenancy({ context: { tenant: 'no-such-tenant' } } as unknown as Request, res, next);
		expect(out.status).toBe(403);
		expect(next).not.toHaveBeenCalled();
	});
});

describe('3. read filters are validated before reaching the database', () => {
	const model = {
		schema: v.object({ id: v.number(), name: v.string(), password: v.string() }),
		excludes: ['password'],
		uniqueKeys: ['id'],
		insertKey: 'id'
	} as unknown as AppModel;
	const ctx = (c: Partial<GetContext>) => ({ query: {}, params: {}, ...c }) as GetContext;

	it('rejects operator objects (NoSQL injection)', () => {
		expect(guardRead(model, ctx({ query: { name: { $ne: '' } } })).error).toMatch(/Invalid value/);
	});
	it("rejects fields that aren't in the schema", () => {
		expect(guardRead(model, ctx({ query: { secret_flag: '1' } })).error).toMatch(/not allowed/);
	});
	it('rejects filtering or sorting on excluded fields', () => {
		expect(guardRead(model, ctx({ query: { 'password>': 'a' } })).error).toMatch(/not allowed/);
		expect(guardRead(model, ctx({ orderBy: 'password' })).error).toMatch(/not allowed/);
	});
	it('rejects bad paging and caps the page size', () => {
		expect(guardRead(model, ctx({ limit: -1 })).error).toBeDefined();
		expect(guardRead(model, ctx({ limit: 'abc' as never })).error).toBeDefined();
		expect(guardRead(model, ctx({ limit: '999999' as never })).options?.limit).toBe(MAX_READ_LIMIT);
		expect(guardRead(model, ctx({})).options?.limit).toBe(MAX_READ_LIMIT);
	});
	it('caps limit=0 too, which the models would read as no limit at all', () => {
		expect(guardRead(model, ctx({ limit: 0 })).options?.limit).toBe(MAX_READ_LIMIT);
		expect(guardRead(model, ctx({ limit: '0' as never })).options?.limit).toBe(MAX_READ_LIMIT);
	});
	it('accepts normal filters, operators and arrays', () => {
		const { error, options } = guardRead(
			model,
			ctx({
				query: { name: 'jo', 'id>': '3', id: ['1', '2'] },
				orderBy: 'name',
				limit: '20' as never
			})
		);
		expect(error).toBeUndefined();
		expect(options?.limit).toBe(20);
	});
});

describe('4. Mongo search terms are escaped and grouped', () => {
	it('matches literally and keeps other conditions', () => {
		const aggregate = vi.fn(() => ({}));
		const context = {
			db: { collection: () => ({ aggregate }) },
			collection: 'posts',
			searchPath: ['title'],
			pipeline: () => [],
			orderBy: ''
		} as unknown as AppModel;
		mongoPrepWhere(context, { search: 'a.*(', query: { owner: 7 } });
		const [stages] = aggregate.mock.calls[0] as unknown as [Params[]];
		const match = stages[0].$match;
		expect(match.owner).toBe(7);
		const regex: RegExp = match.$and[0].$or[0].title.$in[0];
		expect(regex.test('a.*(')).toBe(true);
		expect(regex.test('abbb(')).toBe(false);
	});
});

describe('5. file deletion stays inside the upload folder', () => {
	it('isInside rejects escapes', () => {
		expect(isInside('/up', '/up/a.txt')).toBe(true);
		expect(isInside('/up', '/up/../etc/passwd')).toBe(false);
		expect(isInside('/up', '/up')).toBe(false);
	});

	it('refuses ../ without deleting anything', () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'appbee-unlink-'));
		const uploads = path.join(root, 'uploads');
		fs.ensureDirSync(uploads);
		const outside = path.join(root, 'keep.txt');
		const inside = path.join(uploads, 'ok.txt');
		fs.writeFileSync(outside, 'x');
		fs.writeFileSync(inside, 'x');
		setEnv({ UPLOAD_DIR: uploads });

		const { res, out } = capture();
		useUnlink()({ context: { files: 'ok.txt,../keep.txt' } } as unknown as Request, res);
		expect(out.status).toBe(400);
		expect(fs.existsSync(outside)).toBe(true);
		expect(fs.existsSync(inside)).toBe(true);
		fs.removeSync(root);
	});
});

describe('6. broadcasts stay within the tenant', () => {
	it('drops a change with no tenant and targets the tenant room otherwise', () => {
		const send = vi.fn();
		setEnv({ isMultitenant: true }, { useBus: () => ({ broadcast: send }) });
		broadcast([{ verb: 'create', data: {}, room: 'posts' }]);
		expect(send).not.toHaveBeenCalled();
		broadcast([{ verb: 'create', data: {}, room: 'posts' }], 'acme');
		expect(send).toHaveBeenCalledWith(expect.anything(), 'tenant:acme');
	});
});

describe('6b. single-tenant broadcasts only reach verified sockets', () => {
	it('targets the authenticated room unless publicBroadcasts is set', () => {
		const send = vi.fn();
		setEnv({ isMultitenant: false }, { useBus: () => ({ broadcast: send }) });
		broadcast([{ verb: 'create', data: {}, room: 'posts' }]);
		expect(send).toHaveBeenLastCalledWith(expect.anything(), 'authenticated');
		setEnv(
			{ isMultitenant: false, publicBroadcasts: true },
			{ useBus: () => ({ broadcast: send }) }
		);
		broadcast([{ verb: 'create', data: {}, room: 'posts' }]);
		expect(send).toHaveBeenLastCalledWith(expect.anything(), undefined);
	});

	const fakeSocket = () => {
		const rooms = new Set<string>();
		const handlers: Record<string, () => void> = {};
		return {
			rooms,
			connected: true,
			join: vi.fn((r: string | string[]) => [r].flat().forEach((x) => rooms.add(x))),
			leave: vi.fn((r: string) => rooms.delete(r)),
			once: vi.fn((ev: string, fn: () => void) => {
				handlers[ev] = fn;
			}),
			disconnect: () => handlers.disconnect?.()
		};
	};

	it('joins rooms only with a valid token and leaves them when it expires', async () => {
		vi.useFakeTimers();
		try {
			setEnv({ isMultitenant: true, SECRET: 's', security: { tokenExpiresIn: 60 } });
			const { sign } = await useToken();
			const token = (await sign({ id: 1, tenant: 'acme' }))!;

			const anonymous = fakeSocket();
			await joinVerifiedRooms(anonymous as never, 'not-a-token');
			expect(anonymous.rooms.size).toBe(0);

			const socket = fakeSocket();
			await joinVerifiedRooms(socket as never, token);
			expect([...socket.rooms].sort()).toEqual(['authenticated', 'tenant:acme']);

			vi.advanceTimersByTime(61_000);
			expect(socket.rooms.size).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('9. realtime policies honour next(err)', () => {
	it('stops the chain and answers with the error', () => {
		const { res, out } = capture();
		const handler = vi.fn();
		const deny = (_req: Request, _res: Response, next?: (e?: unknown) => void) =>
			next?.(Object.assign(new Error('Forbidden'), { status: 403 }));
		registerRealtimePolicies([deny, handler])({} as Request, res);
		expect(handler).not.toHaveBeenCalled();
		expect(out.status).toBe(403);
	});

	it('answers 500 when an async handler rejects', async () => {
		const { res, out } = capture();
		registerRealtimePolicies([
			async () => {
				throw new Error('boom');
			}
		])({} as Request, res);
		await vi.waitFor(() => expect(out.status).toBe(500));
		expect(out.body?.error).toBe('Internal Server Error');
	});
});

describe('11. credentials', () => {
	it('still verifies hashes made with the old 8-byte salt', async () => {
		const { scryptSync } = await import('node:crypto');
		const salt = '0011223344556677';
		const legacy = `${scryptSync('pw', salt, 64).toString('hex')}.${salt}`;
		const { verify, hash } = await useHash();
		expect(await verify('pw', legacy)).toBe(true);
		expect(await verify('nope', legacy)).toBe(false);
		const fresh = await hash('pw');
		expect(fresh!.split('.')[1]).toHaveLength(32);
		expect(await verify('pw', fresh!)).toBe(true);
		expect(await verify('pw', 'garbage')).toBe(false);
	});

	it('issues expiring tokens and rejects unsigned ones', async () => {
		setEnv({ SECRET: 'token-secret', security: {} });
		const { sign, verify } = await useToken();
		const token = await sign({ sub: 'u1' });
		const claims = (await verify(token!)) as Params;
		expect(claims.sub).toBe('u1');
		expect(claims.exp).toBeTypeOf('number');

		const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"sub":"admin"}').toString('base64url')}.`;
		expect(await verify(none)).toBeUndefined();
	});
});

describe('12. request bodies', () => {
	const fakeReq = (headers: Params = {}) =>
		Object.assign(new EventEmitter(), { headers }) as unknown as Request;

	it('decodes multi-byte characters split across chunks', () => {
		const req = fakeReq();
		const next = vi.fn();
		useChunkDecoder(req, capture().res, next, {
			isJson: true,
			isUrlEncoded: false,
			bodyLimit: 1024
		})();
		const bytes = Buffer.from(JSON.stringify({ name: 'é' }));
		const cut = bytes.indexOf(0xc3) + 1;
		req.emit('data', bytes.subarray(0, cut));
		req.emit('data', bytes.subarray(cut));
		req.emit('end');
		expect(next).toHaveBeenCalled();
		expect(req.body).toEqual({ name: 'é' });
		expect(req.rawBody).toEqual(bytes);
	});

	it('answers 413 past the limit and 400 for bad JSON', () => {
		const big = capture();
		const req = fakeReq();
		const next = vi.fn();
		useChunkDecoder(req, big.res, next, { isJson: true, isUrlEncoded: false, bodyLimit: 8 })();
		req.emit('data', Buffer.alloc(16));
		req.emit('end');
		expect(big.out.status).toBe(413);
		expect(next).not.toHaveBeenCalled();

		const declared = capture();
		useChunkDecoder(fakeReq({ 'content-length': '100' }), declared.res, next, {
			isJson: true,
			isUrlEncoded: false,
			bodyLimit: 8
		})();
		expect(declared.out.status).toBe(413);

		const bad = capture();
		const req2 = fakeReq();
		useChunkDecoder(req2, bad.res, next, { isJson: true, isUrlEncoded: false, bodyLimit: 1024 })();
		req2.emit('data', Buffer.from('{nope'));
		req2.emit('end');
		expect(bad.out.status).toBe(400);
	});
});
