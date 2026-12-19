import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from "$lib/types.js";
import { restSessionUser, decodeToken } from './session-user.js';
import { clearMocks, mockModules } from '@testapp/index.js';
import { useToken } from '$lib/tools/security.js';

describe('session-user.js', () => {
	beforeAll(() => {
		mockModules();
	});

	afterAll(() => {
		clearMocks();
	})
	describe('restSessionUser', () => {
		it('should be defined', () => {
			expect(restSessionUser).toBeDefined();
			expect(restSessionUser).toBeTypeOf('function');
		});

		it('should have currentUser on request', async () => {
			const { sign } = await useToken();
			const jwt = await sign({ a: 'a' });
			const req = {
				headers: {
					'authorization': `Bearer ${jwt}`
				}
			} as unknown as Request;
			const next = vi.fn(() => {
				expect(req.currentUser).toBe('verified');
			});
			await restSessionUser(req, {} as Response, next);

		});
	})

	describe('decodeToken', () => {
		it('should be defined', () => {
			expect(decodeToken).toBeDefined();
			expect(decodeToken).toBeTypeOf('function');
		});

		it('should have currentUser on request', async () => {
			const { sign } = await useToken();
			const jwt = await sign({ a: 'a' });
			const req = {
				// _query: {},
				// headers: {
				// 	'authorization': `Bearer ${jwt}`
				// }
			} as Request;
			// const next = vi.fn(() => {
			// 	expect(req.currentUser).toBe('verified');
			// });
			await decodeToken(jwt!, req);//(req, {} as Response, next);
			expect(req.currentUser).toBe('verified');

		});
		it('should have undefined currentUser on request', async () => {
			// const { sign } = await useToken();
			// const jwt = await sign({ a: 'a' });
			const req = {
				// _query: {
				// 	sid: 'sid'
				// },
				// headers: {
				// 	'authorization': `Bearer ${jwt}`
				// }
			} as Request;
			await decodeToken('', req);
			// const next = vi.fn(() => {
			// 	expect(req.currentUser).toBeUndefined();
			// });
			// await realtimeSessionUser()(req, {} as Response, next);
			expect(req.currentUser).toBeUndefined();

		});
	})

})
