import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Request, Response, Source } from '$lib/types.js';
import multiTenancy from './multi-tenancy.js';
import { findsTenants, useTenant } from '$lib/utils/configurer.js';
import { appState } from '../tools/app-state.js';
import { mockResponse, fixture } from '@testapp/index.js';

vi.mock('$lib/utils/configurer.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/utils/configurer.js')>();
	return {
		...actual,
		findsTenants: vi.fn(() => false),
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
	});
});
