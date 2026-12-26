import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Request, Response, Source } from '$lib/types.js';
import multiTenancy from './multi-tenancy.js';
import {
	findsTenants,
	identifiesTenants,
	identifyTenant,
	useTenant
} from '$lib/utils/configurer.js';
import { appState } from '../tools/app-state.js';
import { mockResponse, fixture } from '@testapp/index.js';

vi.mock('$lib/utils/configurer.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/utils/configurer.js')>();
	return {
		...actual,
		findsTenants: vi.fn(() => false),
		identifiesTenants: vi.fn(() => false),
		identifyTenant: vi.fn(),
		useTenant: vi.fn(),
		useSource: vi.fn((store: string) => {
			return store === 'core' ? 'core-source' : 'tenant-source';
		})
	};
});

describe('multi-tenancy.js', async () => {
	afterAll(() => {
		vi.clearAllMocks();
	});

	describe('definition', () => {
		it('should define multiTenancy', () => {
			expect(multiTenancy).toBeDefined();
		});
		it('should assert multiTenancy a function', () => {
			expect(multiTenancy).toBeTypeOf('function');
		});
	});

	describe('functional', () => {
		it('should call next when "isMultitenant" is false', () => {
			appState({ env: fixture({ isMultitenant: false }) });
			const next = vi.fn();
			const req = {
				context: {}
			} as Request;

			multiTenancy(req, {} as Response, next);
			expect(req.context).toEqual({});
			expect(req.source).toBe('core-source');
			expect(next).toHaveBeenCalled();
		});

		it('should call next with error when isMultitenant=true and req.context.tenant is not found.', () => {
			appState({ env: fixture({ isMultitenant: true }) });

			const res = mockResponse('error', 'Unable to determine tenant in a multi tenant env.');

			const next = vi.fn(() => {});
			const req = {
				context: {}
			} as Request;
			multiTenancy(req, res, next);
		});
		it('should call next when isMultitenant=true and req.context.tenant is set.', () => {
			appState({ env: fixture({ isMultitenant: true }) });
			const next = vi.fn();
			const req = {
				context: { tenant: 'some-tenant' }
			} as unknown as Request;

			multiTenancy(req, {} as Response, next);
			expect(req.context).toEqual({ tenant: 'some-tenant' });
			expect(req.source).toBe('tenant-source');
			expect(next).toHaveBeenCalled();
		});

		describe('with config/tenants.ts', () => {
			const run = async () => {
				appState({ env: fixture({ isMultitenant: true }) });
				vi.mocked(findsTenants).mockReturnValueOnce(true);
				const req = { context: { tenant: 'acme' } } as unknown as Request;
				const next = vi.fn();
				const json = vi.fn();
				const status = vi.fn(() => ({ json }));
				await multiTenancy(req, { status } as unknown as Response, next);
				return { req, next, json, status };
			};

			it('waits for the tenant, then continues with its connection', async () => {
				const source = fixture<Source>({ db: 'acme' });
				vi.mocked(useTenant).mockResolvedValueOnce(source);
				const { req, next } = await run();
				expect(req.source).toBe(source);
				expect(next).toHaveBeenCalledExactlyOnceWith();
			});
			it('answers 403 when there is no such tenant', async () => {
				vi.mocked(useTenant).mockResolvedValueOnce(undefined);
				const { next, status, json } = await run();
				expect(status).toHaveBeenCalledWith(403);
				expect(json).toHaveBeenCalledWith({ error: 'Unknown tenant.' });
				expect(next).not.toHaveBeenCalled();
			});
			it('answers 503 without the cause when the lookup fails', async () => {
				vi.mocked(useTenant).mockRejectedValueOnce(new Error('password for db1 is wrong'));
				const { next, status, json } = await run();
				expect(status).toHaveBeenCalledWith(503);
				expect(json).toHaveBeenCalledWith({ error: 'Tenant unavailable.' });
				expect(next).not.toHaveBeenCalled();
			});
		});

		describe('with identify in config/tenants.ts', () => {
			const acme = fixture<Source>({ db: 'acme' });
			const run = async (
				named: string | false | undefined | Error,
				user?: { id: number; tenant?: string }
			) => {
				appState({ env: fixture({ isMultitenant: true }) });
				vi.mocked(findsTenants).mockReturnValue(true);
				vi.mocked(identifiesTenants).mockReturnValue(true);
				vi.mocked(useTenant).mockReset().mockResolvedValue(acme);
				vi.mocked(identifyTenant).mockReset();
				if (named instanceof Error) vi.mocked(identifyTenant).mockRejectedValue(named);
				else vi.mocked(identifyTenant).mockResolvedValue(named);
				// As decodeToken leaves it: a token without a tenant gives ''.
				const req = {
					hostname: 'Acme.example.com',
					context: user ? { tenant: user.tenant ?? '' } : {},
					...(user ? { currentUser: user } : {})
				} as unknown as Request;
				const next = vi.fn();
				const json = vi.fn();
				const status = vi.fn(() => ({ json }));
				await multiTenancy(req, { status } as unknown as Response, next);
				vi.mocked(findsTenants).mockReturnValue(false);
				vi.mocked(identifiesTenants).mockReturnValue(false);
				return { req, next, json, status };
			};

			it('picks the database for a request without a token, and signs nobody in', async () => {
				const { req, next } = await run('acme');
				expect(identifyTenant).toHaveBeenCalledWith('acme.example.com');
				expect(req.context.tenant).toBe('acme');
				expect(req.source).toBe(acme);
				expect(req.currentUser).toBeUndefined();
				expect(next).toHaveBeenCalledExactlyOnceWith();
			});
			it("accepts that tenant's own token", async () => {
				const user = { id: 1, tenant: 'acme' };
				const { req, next } = await run('acme', user);
				expect(req.currentUser).toBe(user);
				expect(next).toHaveBeenCalledExactlyOnceWith();
			});
			it.each([
				['for another tenant', { id: 1, tenant: 'globex' }],
				['without a tenant', { id: 1 }]
			])('refuses a token %s', async (_name, user) => {
				const { next, status, json } = await run('acme', user);
				expect(status).toHaveBeenCalledWith(403);
				expect(json).toHaveBeenCalledWith({ error: 'This token is for another tenant.' });
				expect(useTenant).not.toHaveBeenCalled();
				expect(next).not.toHaveBeenCalled();
			});
			it('refuses the request when identify gives false, even with a token', async () => {
				const { next, status, json } = await run(false, { id: 1, tenant: 'acme' });
				expect(status).toHaveBeenCalledWith(403);
				expect(json).toHaveBeenCalledWith({ error: 'Unknown tenant.' });
				expect(next).not.toHaveBeenCalled();
			});
			it('leaves it to the token when identify gives nothing', async () => {
				expect((await run(undefined, { id: 1, tenant: 'acme' })).next).toHaveBeenCalledOnce();
				const { next, status } = await run(undefined);
				expect(status).toHaveBeenCalledWith(401);
				expect(next).not.toHaveBeenCalled();
			});
			it('answers 503 without the cause when identify fails', async () => {
				const { next, status, json } = await run(new Error('registry down at db1'));
				expect(status).toHaveBeenCalledWith(503);
				expect(json).toHaveBeenCalledWith({ error: 'Tenant unavailable.' });
				expect(next).not.toHaveBeenCalled();
			});
		});
	});
});
