import { it, describe, expect, vi } from 'vitest';
import { useDataPager } from './data-pager.js';
import type { AppModel, Params } from '../types.js';
import { fixture } from '@testapp/index.js';

const mockModel = (withError = false) => {
	return {
		schema: {},
		async find() {
			const res = { data: {}, recordCount: 10, error: '' };
			if (withError) {
				res.error = 'Some error';
			}
			return res;
		}
	};
};

describe('data-pager.js', () => {
	it('should be defined', () => {
		expect(useDataPager).toBeDefined();
		expect(useDataPager).toBeTypeOf('function');
	});
	it('should load data with no error', async () => {
		const onPage = vi.fn((data: Params[], next?: () => void) => {
			if (next) {
				next();
			}
		});
		const { start } = useDataPager({
			model: fixture<AppModel>(mockModel()),
			params: {},
			LIMIT: 5,
			debug: false,
			onPage
		});
		expect(start).toBeTypeOf('function');
		await start();
		expect(onPage).toHaveBeenCalled();
	});
	it('should load data with error', async () => {
		const onPage = vi.fn();
		const { start } = useDataPager({
			model: fixture<AppModel>(mockModel(true)),
			params: {},
			LIMIT: 5,
			debug: false,
			onPage
		});
		expect(start).toBeTypeOf('function');
		await start();
		expect(onPage).toHaveBeenCalled();
	});

	describe('page boundaries and errors', () => {
		const run = (
			find: (opts: { offset: number }) => Promise<unknown>,
			extra: Record<string, unknown> = {}
		) =>
			new Promise<number[]>((done) => {
				const pages: number[] = [];
				useDataPager({
					model: { find, instanceName: 'Thing' } as never,
					LIMIT: 2,
					...extra,
					onPage: (data: unknown[], next?: () => void) => {
						pages.push(data.length);
						if (next) next();
						else done(pages);
					}
				} as never).start();
			});

		it('stops after the last full page when the total is an exact multiple', async () => {
			const find = vi.fn(async ({ offset }: { offset: number }) => ({
				data: offset < 4 ? [1, 2] : [],
				recordCount: 4
			}));
			expect(await run(find)).toEqual([2, 2]);
			expect(find).toHaveBeenCalledTimes(2);
		});

		it('still fetches a final partial page', async () => {
			const find = vi.fn(async ({ offset }: { offset: number }) => ({
				data: offset < 4 ? [1, 2] : [3],
				recordCount: 5
			}));
			expect(await run(find)).toEqual([2, 2, 1]);
		});

		it('reports a failed page through onError', async () => {
			const onError = vi.fn();
			const find = vi.fn(async () => ({ error: 'db down' }));
			expect(await run(find, { onError })).toEqual([0]);
			expect(onError).toHaveBeenCalledWith('db down');
		});
	});
});
