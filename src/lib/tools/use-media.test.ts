import { describe, expect, it, vi } from 'vitest';
import { S3Client } from '@aws-sdk/client-s3';
import type { Request, RequestHandler } from '$lib/types.js';
import { useMedia, type MediaOptions } from './use-media.js';

const MiB = 1024 * 1024;

/** A client that signs offline; `send` answers from `replies` by command name. */
const fakeS3 = (replies: Record<string, (input: Record<string, unknown>) => unknown> = {}) => {
	const client = new S3Client({
		region: 'us-east-1',
		credentials: { accessKeyId: 'AKIDTEST', secretAccessKey: 'secret' }
	});
	const sent: Array<{ name: string; input: Record<string, unknown> }> = [];
	vi.spyOn(client, 'send').mockImplementation((async (command: {
		constructor: { name: string };
		input: Record<string, unknown>;
	}) => {
		const name = command.constructor.name;
		sent.push({ name, input: command.input });
		const reply = replies[name];
		if (!reply) throw new Error(`unexpected ${name}`);
		return reply(command.input);
	}) as never);
	return { client, sent };
};

const s3Error = (name: string) => Object.assign(new Error(name), { name, $metadata: {} });

const call = async (handler: RequestHandler, body: unknown) => {
	const out: { status?: number; body?: Record<string, unknown> } = {};
	const res = {
		status(code: number) {
			out.status = code;
			return res;
		},
		json(b: Record<string, unknown>) {
			out.body = b;
			return res;
		}
	};
	await handler({ context: body } as unknown as Request, res as never);
	return out;
};

/** The handlers `use.media` registers, by path. */
const mounted = (routes: ReturnType<typeof useMedia>) => {
	const byPath: Record<string, RequestHandler> = {};
	routes((path, handler) => {
		byPath[path] = handler;
	});
	return {
		presign: byPath['/multipart/presign'],
		signParts: byPath['/multipart/signparts'],
		complete: byPath['/multipart/complete'],
		abort: byPath['/multipart/abort'],
		delete: byPath['/multipart/delete']
	};
};

const setup = (replies?: Parameters<typeof fakeS3>[0], options: Partial<MediaOptions> = {}) => {
	const { client, sent } = fakeS3(replies);
	const media = mounted(
		useMedia({
			bucket: 'bucket',
			s3: client,
			publicBaseUrl: 'https://cdn.example.com/',
			authorize: () => ({ keyPrefix: 'users/7' }),
			...options
		})
	);
	return { media, sent };
};

const KEY = 'users/7/image/2026/12/0b6e7a3c-1a2b-4c3d-8e9f-0123456789ab.png';

describe('use-media.js', () => {
	describe('options', () => {
		it('needs a bucket and a valid part size', () => {
			expect(() => useMedia({ bucket: '' })).toThrow(/bucket/);
			expect(() => useMedia({ bucket: 'b', partSize: MiB })).toThrow(/5 MiB/);
		});
		it('mounts the five routes svesta calls', () => {
			const paths: string[] = [];
			useMedia({ bucket: 'bucket' })((path) => paths.push(path));
			expect(paths).toEqual([
				'/multipart/presign',
				'/multipart/signparts',
				'/multipart/complete',
				'/multipart/abort',
				'/multipart/delete'
			]);
		});
	});

	describe('/multipart/presign', () => {
		it('signs one PUT for a small file, type and length included', async () => {
			const { media } = setup();
			const out = await call(media.presign, {
				fileName: 'Cat.PNG',
				contentType: 'image/png',
				size: 1000,
				__client_time: 'x'
			});
			expect(out.status).toBe(200);
			const body = out.body!;
			expect(body.strategy).toBe('single');
			expect(body.key).toMatch(/^users\/7\/image\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
			expect(body.headers).toEqual({ 'Content-Type': 'image/png' });
			expect(body.publicUrl).toBe(`https://cdn.example.com/${body.key}`);
			const url = new URL(body.url as string);
			expect(url.hostname).toBe('bucket.s3.us-east-1.amazonaws.com');
			expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
			expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
		});

		it('starts a multipart upload for a large file', async () => {
			const { media, sent } = setup({ CreateMultipartUploadCommand: () => ({ UploadId: 'up-1' }) });
			const out = await call(media.presign, {
				fileName: 'clip.mp4',
				contentType: 'video/mp4',
				size: 100 * MiB
			});
			expect(out.body).toMatchObject({
				strategy: 'multipart',
				uploadId: 'up-1',
				partSize: 8 * MiB,
				partCount: 13
			});
			expect(sent[0].input).toMatchObject({ Bucket: 'bucket', ContentType: 'video/mp4' });
		});

		it('refuses types it does not allow, and files too large', async () => {
			const { media } = setup();
			const svg = await call(media.presign, {
				fileName: 'a.svg',
				contentType: 'image/svg+xml',
				size: 10
			});
			expect(svg.status).toBe(415);
			expect(svg.body).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
			expect(typeof svg.body!.error).toBe('string');

			const big = await call(media.presign, {
				fileName: 'a.png',
				contentType: 'image/png',
				size: 26 * MiB
			});
			expect(big.status).toBe(413);
			expect(big.body).toMatchObject({ code: 'FILE_TOO_LARGE' });
		});

		it('answers 400 for a bad body', async () => {
			const { media } = setup();
			const out = await call(media.presign, { fileName: 'a.png', contentType: 'image/png' });
			expect(out.status).toBe(400);
		});

		it('answers 403 when authorize says no, and an error status it throws', async () => {
			const denied = setup(undefined, { authorize: () => false });
			expect((await call(denied.media.presign, {})).status).toBe(403);

			const unauth = setup(undefined, {
				authorize: () => {
					throw Object.assign(new Error('Sign in first'), { status: 401 });
				}
			});
			const out = await call(unauth.media.presign, {});
			expect(out).toEqual({ status: 401, body: { code: 'DENIED', error: 'Sign in first' } });
		});
	});

	describe('/multipart/signparts', () => {
		it('signs each part asked for', async () => {
			const { media } = setup();
			const out = await call(media.signParts, { key: KEY, uploadId: 'up-1', partNumbers: [2] });
			const urls = out.body!.urls as Array<{ partNumber: number; url: string }>;
			expect(urls).toHaveLength(1);
			expect(urls[0].partNumber).toBe(2);
			const url = new URL(urls[0].url);
			expect(url.searchParams.get('partNumber')).toBe('2');
			expect(url.searchParams.get('uploadId')).toBe('up-1');
		});

		it("refuses another caller's key, or one it did not make", async () => {
			const { media } = setup();
			for (const key of [
				KEY.replace('users/7', 'users/8'),
				'users/7/../8/image/2026/12/x.png',
				'users/7/script/2026/12/0b6e7a3c-1a2b-4c3d-8e9f-0123456789ab.png'
			]) {
				const out = await call(media.signParts, { key, uploadId: 'u', partNumbers: [1] });
				expect(out.status).toBe(403);
			}
		});
	});

	describe('/multipart/complete', () => {
		const parts = [
			{ partNumber: 2, etag: '"b"' },
			{ partNumber: 1, etag: '"a"' }
		];

		it('completes in part order and answers the size and public URL', async () => {
			const { media, sent } = setup({
				CompleteMultipartUploadCommand: () => ({}),
				HeadObjectCommand: () => ({ ContentLength: 12 * MiB })
			});
			const out = await call(media.complete, { key: KEY, uploadId: 'up-1', parts });
			expect(out.body).toEqual({
				key: KEY,
				size: 12 * MiB,
				publicUrl: `https://cdn.example.com/${KEY}`
			});
			expect(sent[0].input.MultipartUpload).toEqual({
				Parts: [
					{ PartNumber: 1, ETag: '"a"' },
					{ PartNumber: 2, ETag: '"b"' }
				]
			});
		});

		it('takes a retry after a lost answer as success', async () => {
			const { media } = setup({
				CompleteMultipartUploadCommand: () => {
					throw s3Error('NoSuchUpload');
				},
				HeadObjectCommand: () => ({ ContentLength: 10 })
			});
			const out = await call(media.complete, { key: KEY, uploadId: 'up-1', parts });
			expect(out.status).toBe(200);
		});

		it('removes an object larger than its rule allows', async () => {
			const { media, sent } = setup({
				CompleteMultipartUploadCommand: () => ({}),
				HeadObjectCommand: () => ({ ContentLength: 30 * MiB }),
				DeleteObjectCommand: () => ({})
			});
			const out = await call(media.complete, { key: KEY, uploadId: 'up-1', parts });
			expect(out.status).toBe(422);
			expect(sent.map((s) => s.name)).toContain('DeleteObjectCommand');
		});

		it('keeps storage details out of the answer', async () => {
			const { media } = setup({
				CompleteMultipartUploadCommand: () => {
					throw s3Error('AccessDenied');
				}
			});
			const out = await call(media.complete, { key: KEY, uploadId: 'up-1', parts });
			expect(out).toEqual({
				status: 502,
				body: { code: 'STORAGE_ERROR', error: 'Storage service error' }
			});
		});
	});

	describe('/multipart/abort', () => {
		it('aborts, and an upload already gone is fine', async () => {
			const { media } = setup({
				AbortMultipartUploadCommand: () => {
					throw s3Error('NoSuchUpload');
				}
			});
			const out = await call(media.abort, { key: KEY, uploadId: 'up-1' });
			expect(out.status).toBe(200);
		});
	});

	describe('/multipart/delete', () => {
		it('deletes public URLs and bare keys that are the caller’s', async () => {
			const { media, sent } = setup({ DeleteObjectsCommand: () => ({}) });
			const out = await call(media.delete, {
				urls: [`https://cdn.example.com/${KEY}`, KEY, `/${KEY}`]
			});
			expect(out).toEqual({ status: 200, body: { deleted: 1 } });
			expect(sent[0].input.Delete).toEqual({ Objects: [{ Key: KEY }], Quiet: true });
		});

		it('refuses the whole request when one URL is not the caller’s', async () => {
			const { media, sent } = setup({ DeleteObjectsCommand: () => ({}) });
			const out = await call(media.delete, {
				urls: [KEY, 'https://elsewhere.example.com/users/7/image/x.png']
			});
			expect(out.status).toBe(403);
			expect(sent).toHaveLength(0);
		});

		it('maps URLs through keyFromUrl', async () => {
			const { media, sent } = setup(
				{ DeleteObjectsCommand: () => ({}) },
				{ keyFromUrl: (url) => url.replace('media://', '') }
			);
			await call(media.delete, { urls: [`media://${KEY}`] });
			expect(sent[0].input.Delete).toMatchObject({ Objects: [{ Key: KEY }] });
		});

		it('answers 502 when S3 could not delete some', async () => {
			const { media } = setup({
				DeleteObjectsCommand: () => ({ Errors: [{ Key: KEY, Code: 'AccessDenied' }] })
			});
			const out = await call(media.delete, { urls: [KEY] });
			expect(out.status).toBe(502);
		});
	});
});
