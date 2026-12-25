import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { base, clearMocks, mockModules } from '@testapp/index.js';
import { work, createWorker } from './worker.js';
import { workerState } from '../tools/app-state.js';
import { utils } from '$lib/index.js';

describe('worker.js', async () => {
	beforeAll(async () => {
		mockModules();
	});

	afterAll(async () => {
		clearMocks();
	});
	describe('creatWorker', async () => {
		describe('Definition', async () => {
			it('expects createWorker to be defined ', async () => {
				expect(createWorker).toBeDefined();
				expect(createWorker).toBeTypeOf('function');
			});
		});
		describe('createWorker functionality', async () => {
			it('expects worker to be created successfully with bus enabled ', async () => {
				const workerApp = vi.fn();
				await createWorker(base, workerApp);
				expect(workerApp).toHaveBeenCalled();
			});
			it('expects worker to throw error with bus disabled ', async () => {
				const workerApp = vi.fn();

				await expect(
					async () => await createWorker(base, workerApp, { bus: null })
				).rejects.toThrowError(/Sorry/);
			});
		});
	});
	describe('startWorker', async () => {
		describe('Definition', async () => {
			it('expects startWorker to be defined ', async () => {
				expect(work).toBeDefined();
				expect(work).toBeTypeOf('function');
			});
		});
		describe('startWorker functionality', async () => {
			it('expects worker to be started successfully ', async () => {
				const workerApp = vi.fn();
				await work(base, workerApp);
				const { useRedis } = workerState();
				expect(utils.useFetch).toBeDefined();
				expect(useRedis).toBeDefined();
				const { configure } = utils.useFetch();
				expect(configure).toBeDefined();
				expect(workerApp).toHaveBeenCalled();
			});
			it('expects the plugins and jobs on the state when the app is called', async () => {
				const workerApp = vi.fn(() => {
					const { plugin, job } = workerState();
					expect(plugin.listFolders('any')).toBe('listFolders');
					expect(job).toHaveProperty('loadSMS', expect.any(Function));
				});
				await work(base, workerApp);
				expect(workerApp).toHaveBeenCalledOnce();
				expect(workerState()).not.toHaveProperty('useJob');
				expect(utils).not.toHaveProperty('usePlugin');
			});
			it('expects to throw error ', async () => {
				const workerApp = vi.fn();
				await expect(async () => await work('non-existent-dir', workerApp)).rejects.toThrowError();
			});
		});
	});
});
