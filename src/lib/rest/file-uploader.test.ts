import { describe, it, expect, vi, afterEach } from 'vitest';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import useFileUploader from './file-uploader.js';
import { DEFAULT_BODY_LIMITS } from './body-limits.js';
import type { MultiPartFile, NextFunction, Request, Response } from '#lib/types.js';

const BOUNDARY = '----appbeeTestBoundary';

type Part = { name: string; value: string; filename?: string };
const multipart = (parts: Part[]) =>
	parts
		.map((part) =>
			[
				`--${BOUNDARY}`,
				part.filename
					? `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: text/plain`
					: `Content-Disposition: form-data; name="${part.name}"`,
				'',
				part.value
			].join('\r\n')
		)
		.join('\r\n') + `\r\n--${BOUNDARY}--\r\n`;

/** Runs the uploader on a body and resolves once it calls next or answers. */
const upload = (
	body: string,
	limits = DEFAULT_BODY_LIMITS,
	contentType = `multipart/form-data; boundary=${BOUNDARY}`
) =>
	new Promise<{
		req: Request;
		res: Response & EventEmitter;
		status?: number;
		body?: unknown;
		passed: boolean;
	}>((resolve) => {
		const req = Object.assign(new PassThrough(), {
			headers: { 'content-type': contentType }
		}) as unknown as Request;
		const res = Object.assign(new EventEmitter(), {
			status(code: number) {
				result.status = code;
				return res;
			},
			json(payload: unknown) {
				result.body = payload;
				resolve(result);
				return res;
			}
		}) as unknown as Response & EventEmitter;
		const result: {
			req: Request;
			res: Response & EventEmitter;
			status?: number;
			body?: unknown;
			passed: boolean;
		} = { req, res, passed: false };
		const next = vi.fn(() => {
			result.passed = true;
			resolve(result);
		}) as unknown as NextFunction;
		useFileUploader(req, res, next, limits);
		(req as unknown as PassThrough).end(body);
	});

const tempDirs: string[] = [];
afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => fs.remove(dir)));
});

describe('file uploader', () => {
	it('hands over fields and files, each file saved under a random temporary name', async () => {
		const { req, passed } = await upload(
			multipart([
				{ name: 'title', value: 'Report' },
				{ name: 'doc', value: 'hello', filename: 'report.txt' }
			])
		);
		expect(passed).toBe(true);
		expect(req.body).toEqual({ data: { title: 'Report' } });
		const [file] = req.files as MultiPartFile[];
		expect(file).toMatchObject({ fieldname: 'doc', filename: 'report.txt', ext: '.txt' });
		expect(path.basename(file.path)).toMatch(/^appbee-[0-9a-f-]{36}\.txt$/);
		expect(await fs.readFile(file.path, 'utf8')).toBe('hello');
		await fs.remove(file.path);
	});

	it('moves a file with renameTo, and refuses names that leave the folder', async () => {
		const { req } = await upload(multipart([{ name: 'doc', value: 'hi', filename: 'a.txt' }]));
		const [file] = req.files as MultiPartFile[];
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'appbee-upload-'));
		tempDirs.push(dir);
		for (const bad of ['../escape.txt', 'sub/x.txt', '..', '', 'a\0b']) {
			expect(await file.renameTo(dir, bad)).toEqual({ error: `Invalid file name - ${bad}` });
		}
		const moved = await file.renameTo(dir, 'saved.txt');
		expect(moved.data?.src).toBe(path.join(dir, 'saved.txt'));
		expect(await fs.readFile(path.join(dir, 'saved.txt'), 'utf8')).toBe('hi');
		expect(await fs.pathExists(file.path)).toBe(false);
	});

	it('answers 413 for a file over the size limit, and removes the temporary file', async () => {
		const result = await upload(
			multipart([{ name: 'doc', value: 'x'.repeat(64), filename: 'big.txt' }]),
			{ ...DEFAULT_BODY_LIMITS, fileSize: 16 }
		);
		expect(result.passed).toBe(false);
		expect(result.status).toBe(413);
		const remove = vi.spyOn(fs, 'remove');
		result.res.emit('close');
		const [[tmp]] = remove.mock.calls as unknown as [[string]];
		remove.mockRestore();
		expect(path.basename(tmp)).toMatch(/^appbee-[0-9a-f-]{36}\.txt$/);
		await vi.waitFor(async () => expect(await fs.pathExists(tmp)).toBe(false));
	});

	it('answers 413 for too many files or fields', async () => {
		const files = multipart(
			[1, 2, 3].map((n) => ({ name: `f${n}`, value: 'x', filename: `${n}.txt` }))
		);
		expect((await upload(files, { ...DEFAULT_BODY_LIMITS, files: 2 })).status).toBe(413);
		const fields = multipart([1, 2, 3].map((n) => ({ name: `k${n}`, value: 'v' })));
		expect((await upload(fields, { ...DEFAULT_BODY_LIMITS, fields: 2 })).status).toBe(413);
	});

	it('answers 400 for a request that is not multipart', async () => {
		const result = await upload('{}', DEFAULT_BODY_LIMITS, 'application/json');
		expect(result).toMatchObject({ status: 400, passed: false });
	});

	it('answers 400 for a malformed multipart body', async () => {
		const result = await upload(
			`--${BOUNDARY}\r\nContent-Disposition: form-data; name="a"\r\n\r\nunterminated`
		);
		expect(result).toMatchObject({ status: 400, passed: false });
	});
});
