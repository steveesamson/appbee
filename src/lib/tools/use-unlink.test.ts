import fs from 'fs-extra';
import { expect, describe, it, beforeAll } from 'vitest';
import type { Request } from '$lib/types.js';
import { appState } from '$lib/tools/app-state.js';

import { useUnlink } from './use-unlink.js';
import { mockResponse, fixture } from '@testapp/index.js';

const fileName = '/tmp/testfile.txt';

describe('use-unlink.js', () => {
	beforeAll(() => {
		appState({ env: fixture({ UPLOAD_DIR: '/tmp' }) });
		fs.writeFileSync(fileName, 'test-file');
	});

	describe('useUnlink', async () => {
		it('should be defined', async () => {
			expect(useUnlink).toBeDefined();
			expect(useUnlink).toBeTypeOf('function');
		});
		it('should unlink file', async () => {
			const res = mockResponse('text', 'Files successfully deleted');

			const req = {
				context: { files: 'testfile.txt,non-existent.txt' }
			} as unknown as Request;

			await useUnlink()(req, res);
		});

		it('should return error during unlink file', async () => {
			const res = mockResponse('error', 'There are no files');

			const req = {
				context: {}
			} as unknown as Request;
			await useUnlink()(req, res);
		});
	});

	describe('where the names come from', () => {
		const dir = '/tmp/appbee-unlink-test';
		const capture = () => {
			const out: { status?: number; body?: unknown } = {};
			const res = {
				status(code: number) {
					out.status = code;
					return res;
				},
				json(body: unknown) {
					out.body = body;
					return res;
				}
			};
			return { res: res as never, out };
		};
		const make = (...names: string[]) => {
			fs.ensureDirSync(dir);
			for (const name of names) fs.writeFileSync(`${dir}/${name}`, 'x');
		};
		const run = (req: object) => {
			appState({ env: fixture({ UPLOAD_DIR: dir }) });
			const { res, out } = capture();
			useUnlink()(req as Request, res);
			return out;
		};

		it.each([
			['the top of the body', { context: { files: 'a.txt' } }],
			['data', { context: { data: { files: 'a.txt' } } }],
			[
				'the query string, as DELETE sends it',
				{ context: { params: {}, query: { files: 'a.txt' } } }
			],
			[
				'the raw body, when validation dropped it',
				{ context: { data: {} }, body: { files: 'a.txt' } }
			],
			['the raw query string', { context: {}, query: { files: 'a.txt' } }]
		])('reads files from %s', (_where, req) => {
			make('a.txt');
			const out = run(req);
			expect(out.status).toBe(200);
			expect(fs.existsSync(`${dir}/a.txt`)).toBe(false);
		});

		it('takes an array of names as well as a comma-separated string', () => {
			make('b.txt', 'c.txt');
			expect(run({ context: { data: { files: ['b.txt', ' c.txt '] } } }).status).toBe(200);
			expect(fs.existsSync(`${dir}/b.txt`) || fs.existsSync(`${dir}/c.txt`)).toBe(false);
		});

		it('still refuses a name outside the upload folder, from any place', () => {
			make('d.txt');
			const out = run({ context: { query: { files: 'd.txt,../escape.txt' } } });
			expect(out).toEqual({ status: 400, body: { error: 'Invalid file path' } });
			expect(fs.existsSync(`${dir}/d.txt`)).toBe(true);
		});
	});
});
