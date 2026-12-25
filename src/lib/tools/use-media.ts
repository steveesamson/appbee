import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { StatusCodes } from 'http-status-codes';
import type { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import type { Params, Request, RequestHandler, Response } from '$lib/types.js';
import { errorMessage } from '../utils/handle-error.js';
import { log } from '$lib/tools/logger.js';

/*
 * The server side of svesta's S3 uploads (`s3?: string | S3Options`): the routes a store's `.s3`
 * calls under its endpoint. Files go straight from the browser to the bucket; these routes only
 * sign, check and finish. Every route is a POST with a JSON body, answered with JSON at the top
 * level, which is how svesta reads it.
 */

/** One kind of file the routes accept. */
export type MediaRule = {
	/** A path segment of the key, e.g. `image`: letters, digits and `-` only. */
	category: string;
	/** Exact MIME types, or a `type/*` wildcard. */
	mimeTypes: readonly string[];
	/** The largest file allowed, in bytes. */
	maxSize: number;
};

/** Who the caller is, as far as their keys go. */
export type MediaContext = {
	/** Where this caller's files go, e.g. `users/42/`. Default `uploads/`. */
	keyPrefix?: string;
};

export type MediaOptions = {
	/** The bucket files go to. */
	bucket: string;
	/**
	 * An S3 client, or the config to make one. Default: a client configured from the environment
	 * (`AWS_REGION`, the usual credential chain). S3-compatible stores take an `endpoint` here.
	 */
	s3?: S3Client | S3ClientConfig;
	/**
	 * Runs on every request, after your policies. Return the caller's key prefix, or `false` to
	 * answer 403; an error with a numeric `status` answers with that status and its message.
	 */
	authorize?: (req: Request) => MediaContext | false | Promise<MediaContext | false>;
	/** Answers carry `publicUrl`: this, a `/`, then the key. E.g. your CDN's address. */
	publicBaseUrl?: string;
	/** What may be uploaded, and how large. Default `DEFAULT_MEDIA_RULES`. */
	rules?: readonly MediaRule[];
	/** Files up to this size go up in one presigned PUT; larger ones as multipart. Default 16 MiB. */
	multipartThreshold?: number;
	/** The part size for multipart uploads, at least 5 MiB. Raised for huge files. Default 8 MiB. */
	partSize?: number;
	/** How long presigned URLs last, in seconds. Default 900. */
	presignExpiresIn?: number;
	/**
	 * The key of an uploaded file's URL, for `/delete`. Default: the URL with `publicBaseUrl` taken
	 * off, or the URL itself when it is a bare key. Set it when svesta's `resolveUrl` makes other URLs.
	 */
	keyFromUrl?: (url: string) => string | undefined;
};

/**
 * Registers the routes with a route's `post`, under the endpoint svesta's `s3` names:
 * - `/multipart/presign`: one presigned PUT for a small file, a multipart upload for a large one;
 * - `/multipart/signparts`: presigned PUTs for parts of a multipart upload;
 * - `/multipart/complete`: finishes a multipart upload and checks its size;
 * - `/multipart/abort`: aborts a multipart upload, freeing its parts;
 * - `/multipart/delete`: deletes uploaded files by URL, only the caller's own.
 */
export type MediaRoutes = (post: (path: string, handler: RequestHandler) => unknown) => void;

const MiB = 1024 * 1024;
/** S3's limits: at most 10,000 parts, each but the last at least 5 MiB. */
const MAX_PARTS = 10_000;
const MIN_PART_SIZE = 5 * MiB;
const MAX_SIGN_BATCH = 50;
/** DeleteObjects takes at most 1000 keys. */
const MAX_DELETE = 1000;

export const DEFAULT_MEDIA_RULES: readonly MediaRule[] = [
	{
		category: 'image',
		// No SVG: it can carry scripts.
		mimeTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'],
		maxSize: 25 * MiB
	},
	{
		category: 'video',
		mimeTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
		maxSize: 5 * 1024 * MiB
	},
	{
		category: 'document',
		mimeTypes: [
			'application/pdf',
			'text/plain',
			'text/csv',
			'application/msword',
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'application/vnd.ms-excel',
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'application/vnd.ms-powerpoint',
			'application/vnd.openxmlformats-officedocument.presentationml.presentation'
		],
		maxSize: 512 * MiB
	}
];

/** An error answered as `{ error, code }` with its status. */
class MediaError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string
	) {
		super(message);
		this.name = 'MediaError';
	}
}

const badRequest = (message: string) =>
	new MediaError(StatusCodes.BAD_REQUEST, 'INVALID_REQUEST', message);
const forbiddenKey = () =>
	new MediaError(StatusCodes.FORBIDDEN, 'FORBIDDEN_KEY', 'Key is not allowed');

type SDK = typeof import('@aws-sdk/client-s3');
type Presigner = typeof import('@aws-sdk/s3-request-presigner');

/** The SDK is an optional peer dependency: loaded on the first request, not with appbee. */
const loadSdk = async (): Promise<{ sdk: SDK; presigner: Presigner }> => {
	try {
		const [sdk, presigner] = await Promise.all([
			import('@aws-sdk/client-s3'),
			import('@aws-sdk/s3-request-presigner')
		]);
		return { sdk, presigner };
	} catch {
		throw new Error(
			'use.media needs @aws-sdk/client-s3 and @aws-sdk/s3-request-presigner: install both.'
		);
	}
};

const isClient = (s3: MediaOptions['s3']): s3 is S3Client =>
	!!s3 && typeof (s3 as S3Client).send === 'function';

const isRecord = (value: unknown): value is Params =>
	!!value && typeof value === 'object' && !Array.isArray(value);

/** The request's fields: svesta posts them at the top of the body, which is `req.context` on POST. */
const bodyOf = (req: Request): Params => {
	const context = req.context as Params | undefined;
	const raw = (req as unknown as { body?: unknown }).body;
	if (isRecord(context)) return context;
	if (isRecord(raw)) return raw;
	throw badRequest('The request body must be a JSON object');
};

const asString = (body: Params, field: string, maxLength: number): string => {
	const v = body[field];
	if (typeof v !== 'string' || v.length === 0 || v.length > maxLength) {
		throw badRequest(`"${field}" must be a non-empty string of at most ${maxLength} characters`);
	}
	return v;
};

const asPositiveInt = (body: Params, field: string): number => {
	const v = body[field];
	if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) {
		throw badRequest(`"${field}" must be a positive integer`);
	}
	return v;
};

const normalisePrefix = (prefix: string | undefined): string => {
	const p = (prefix ?? 'uploads/').replace(/^\/+/, '');
	if (p.split('/').includes('..')) throw new Error(`use.media: invalid key prefix "${prefix}"`);
	return p === '' || p.endsWith('/') ? p : `${p}/`;
};

/** Keys are made here only: `<prefix><category>/<yyyy>/<mm>/<uuid><.ext>`. */
const buildKey = (prefix: string, category: string, fileName: string): string => {
	const now = new Date();
	const yyyy = now.getUTCFullYear();
	const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
	const rawExt = extname(fileName).toLowerCase();
	const ext = /^\.[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : '';
	return `${prefix}${category}/${yyyy}/${mm}/${randomUUID()}${ext}`;
};

const parseParts = (raw: unknown): Array<{ partNumber: number; etag: string }> => {
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PARTS) {
		throw badRequest(`"parts" must be an array of 1 to ${MAX_PARTS} items`);
	}
	const seen = new Set<number>();
	return raw
		.map((item) => {
			if (!isRecord(item)) throw badRequest('Each part must be an object');
			const partNumber = asPositiveInt(item, 'partNumber');
			const etag = asString(item, 'etag', 200);
			if (partNumber > MAX_PARTS || seen.has(partNumber)) {
				throw badRequest('Invalid or duplicate part number');
			}
			seen.add(partNumber);
			return { partNumber, etag };
		})
		.sort((a, b) => a.partNumber - b.partNumber);
};

const formatBytes = (n: number): string =>
	n >= 1024 * MiB ? `${+(n / (1024 * MiB)).toFixed(1)} GiB` : `${+(n / MiB).toFixed(1)} MiB`;

/** S3's error name, without importing S3ServiceException. */
const s3ErrorName = (err: unknown): string | undefined =>
	isRecord(err) && isRecord(err.$metadata) && typeof err.name === 'string' ? err.name : undefined;

const toAnswer = (err: unknown): { status: number; code: string; error: string } => {
	if (err instanceof MediaError) return { status: err.status, code: err.code, error: err.message };
	const s3Name = s3ErrorName(err);
	if (s3Name) {
		switch (s3Name) {
			case 'NoSuchUpload':
				return { status: 404, code: 'UPLOAD_NOT_FOUND', error: 'Upload not found or expired' };
			case 'InvalidPart':
			case 'InvalidPartOrder':
			case 'EntityTooSmall':
				return {
					status: 422,
					code: 'INVALID_PARTS',
					error: 'Uploaded parts are invalid or incomplete'
				};
			case 'SlowDown':
			case 'ServiceUnavailable':
				return { status: 503, code: 'STORAGE_BUSY', error: 'Storage is busy, please retry' };
			default:
				// Bucket and IAM details stay on the server.
				return { status: 502, code: 'STORAGE_ERROR', error: 'Storage service error' };
		}
	}
	// An error from `authorize` with a client status keeps its message.
	const status = isRecord(err) ? Number(err.status ?? err.statusCode) : NaN;
	if (Number.isInteger(status) && status >= 400 && status < 500) {
		return { status, code: 'DENIED', error: errorMessage(err) || 'Denied' };
	}
	return { status: 500, code: 'INTERNAL', error: 'Internal Server Error' };
};

/**
 * The routes svesta's S3 uploads call, as appbee handlers. Mount them under the endpoint you give
 * svesta's `s3`:
 *
 * ```ts
 * const { post } = Route('Uploads', '/uploads');
 * use.media({ bucket: 'my-bucket', publicBaseUrl: 'https://cdn.example.com' })(post);
 * ```
 */
export const useMedia = (options: MediaOptions): MediaRoutes => {
	const {
		bucket,
		s3: s3Option,
		authorize,
		publicBaseUrl,
		rules = DEFAULT_MEDIA_RULES,
		multipartThreshold = 16 * MiB,
		partSize: preferredPartSize = 8 * MiB,
		presignExpiresIn = 900,
		keyFromUrl
	} = options;

	if (!bucket) throw new Error('use.media: `bucket` is required');
	if (preferredPartSize < MIN_PART_SIZE)
		throw new Error('use.media: `partSize` must be at least 5 MiB');
	if (!(multipartThreshold > 0))
		throw new Error('use.media: `multipartThreshold` must be positive');
	for (const rule of rules) {
		if (!/^[a-z0-9-]+$/i.test(rule.category)) {
			throw new Error(
				`use.media: rule category "${rule.category}" may hold only letters, digits and -`
			);
		}
	}

	let ready: Promise<{ sdk: SDK; presigner: Presigner; client: S3Client }> | undefined;
	const s3 = () =>
		(ready ??= loadSdk().then(({ sdk, presigner }) => ({
			sdk,
			presigner,
			client: isClient(s3Option) ? s3Option : new sdk.S3Client(s3Option ?? {})
		}))).catch((e) => {
			ready = undefined;
			throw e;
		});

	const base = publicBaseUrl?.replace(/\/+$/, '');

	const publicUrlFor = (key: string): string | undefined =>
		base ? `${base}/${key.split('/').map(encodeURIComponent).join('/')}` : undefined;

	const withPublicUrl = (key: string) => {
		const publicUrl = publicUrlFor(key);
		return publicUrl ? { publicUrl } : {};
	};

	const findRule = (contentType: string): MediaRule | undefined =>
		rules.find((r) =>
			r.mimeTypes.some((m) =>
				m.endsWith('/*') ? contentType.startsWith(m.slice(0, -1)) : m === contentType
			)
		);

	const prefixFor = async (req: Request): Promise<string> => {
		const context = authorize ? await authorize(req) : {};
		if (context === false) throw new MediaError(StatusCodes.FORBIDDEN, 'FORBIDDEN', 'Forbidden');
		return normalisePrefix(context?.keyPrefix);
	};

	/**
	 * A key the client sends back must be one these routes made for this caller: under their
	 * prefix and of the exact shape `buildKey` makes. Returns the rule of its category.
	 */
	const ownedRule = (key: string, prefix: string): MediaRule => {
		if (key.length > 1024 || !key.startsWith(prefix)) throw forbiddenKey();
		const match = /^([a-z0-9-]+)\/\d{4}\/\d{2}\/[0-9a-f-]{36}(\.[a-z0-9]{1,10})?$/i.exec(
			key.slice(prefix.length)
		);
		const rule = match ? rules.find((r) => r.category === match[1]) : undefined;
		if (!rule) throw forbiddenKey();
		return rule;
	};

	const defaultKeyFromUrl = (url: string): string | undefined => {
		if (base && url.startsWith(`${base}/`)) {
			try {
				return url
					.slice(base.length + 1)
					.split('/')
					.map(decodeURIComponent)
					.join('/');
			} catch {
				return undefined;
			}
		}
		// svesta puts the bare key in place of the blob: URL when there is no publicUrl.
		return /^[a-z][a-z0-9+.-]*:/i.test(url) ? undefined : url.replace(/^\/+/, '');
	};

	const handle =
		(name: string, fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
		async (req: Request, res: Response) => {
			try {
				await fn(req, res);
			} catch (err) {
				const { status, ...body } = toAnswer(err);
				if (status >= 500) log.error(`use.media ${name}:`, errorMessage(err));
				res.status(status).json(body);
			}
		};

	const presign = handle('presign', async (req, res) => {
		const prefix = await prefixFor(req);
		const body = bodyOf(req);
		const fileName = asString(body, 'fileName', 255);
		const contentType = asString(body, 'contentType', 127).toLowerCase();
		const size = asPositiveInt(body, 'size');

		const rule = findRule(contentType);
		if (!rule) {
			throw new MediaError(
				StatusCodes.UNSUPPORTED_MEDIA_TYPE,
				'UNSUPPORTED_MEDIA_TYPE',
				`Content type "${contentType}" is not allowed`
			);
		}
		if (size > rule.maxSize) {
			throw new MediaError(
				StatusCodes.REQUEST_TOO_LONG,
				'FILE_TOO_LARGE',
				`${rule.category} files may be at most ${formatBytes(rule.maxSize)}`
			);
		}

		const key = buildKey(prefix, rule.category, fileName);
		const { sdk, presigner, client } = await s3();

		if (size <= multipartThreshold) {
			// Type and length are signed: S3 refuses a PUT of any other type or size.
			const url = await presigner.getSignedUrl(
				client,
				new sdk.PutObjectCommand({
					Bucket: bucket,
					Key: key,
					ContentType: contentType,
					ContentLength: size
				}),
				{
					expiresIn: presignExpiresIn,
					signableHeaders: new Set(['content-type', 'content-length'])
				}
			);
			res.status(StatusCodes.OK).json({
				strategy: 'single',
				key,
				url,
				method: 'PUT',
				headers: { 'Content-Type': contentType },
				expiresIn: presignExpiresIn,
				...withPublicUrl(key)
			});
			return;
		}

		// Larger parts for huge files, to stay within 10,000 parts.
		const partSize = Math.max(preferredPartSize, Math.ceil(size / MAX_PARTS / MiB) * MiB);
		const created = await client.send(
			new sdk.CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType })
		);
		if (!created.UploadId) {
			throw new MediaError(StatusCodes.BAD_GATEWAY, 'STORAGE_ERROR', 'Storage gave no upload id');
		}
		res.status(StatusCodes.OK).json({
			strategy: 'multipart',
			key,
			uploadId: created.UploadId,
			partSize,
			partCount: Math.ceil(size / partSize),
			...withPublicUrl(key)
		});
	});

	const signParts = handle('sign-parts', async (req, res) => {
		const prefix = await prefixFor(req);
		const body = bodyOf(req);
		const key = asString(body, 'key', 1024);
		const uploadId = asString(body, 'uploadId', 1024);
		ownedRule(key, prefix);

		const raw = body.partNumbers;
		if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SIGN_BATCH) {
			throw badRequest(`"partNumbers" must be an array of 1 to ${MAX_SIGN_BATCH} integers`);
		}
		const partNumbers = raw.map((n) => {
			if (!Number.isInteger(n) || n < 1 || n > MAX_PARTS) {
				throw badRequest(`Part numbers must be integers from 1 to ${MAX_PARTS}`);
			}
			return n as number;
		});

		const { sdk, presigner, client } = await s3();
		const urls = await Promise.all(
			partNumbers.map(async (partNumber) => ({
				partNumber,
				url: await presigner.getSignedUrl(
					client,
					new sdk.UploadPartCommand({
						Bucket: bucket,
						Key: key,
						UploadId: uploadId,
						PartNumber: partNumber
					}),
					{ expiresIn: presignExpiresIn }
				)
			}))
		);
		res.status(StatusCodes.OK).json({ urls, expiresIn: presignExpiresIn });
	});

	const complete = handle('complete', async (req, res) => {
		const prefix = await prefixFor(req);
		const body = bodyOf(req);
		const key = asString(body, 'key', 1024);
		const uploadId = asString(body, 'uploadId', 1024);
		const rule = ownedRule(key, prefix);
		const parts = parseParts(body.parts);
		const { sdk, client } = await s3();

		// A retry after a lost answer finds the upload gone and the object there: that is success.
		let alreadyCompleted = false;
		try {
			await client.send(
				new sdk.CompleteMultipartUploadCommand({
					Bucket: bucket,
					Key: key,
					UploadId: uploadId,
					MultipartUpload: {
						Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag }))
					}
				})
			);
		} catch (err) {
			if (s3ErrorName(err) !== 'NoSuchUpload') throw err;
			alreadyCompleted = true;
		}

		let size: number;
		try {
			const head = await client.send(new sdk.HeadObjectCommand({ Bucket: bucket, Key: key }));
			size = head.ContentLength ?? 0;
		} catch (err) {
			if (alreadyCompleted) {
				throw new MediaError(
					StatusCodes.NOT_FOUND,
					'UPLOAD_NOT_FOUND',
					'Upload not found or expired'
				);
			}
			throw err;
		}

		// Part URLs do not sign sizes, so check the whole object.
		if (size <= 0 || size > rule.maxSize) {
			await client
				.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: key }))
				.catch(() => undefined);
			throw new MediaError(
				StatusCodes.UNPROCESSABLE_ENTITY,
				'UPLOAD_REJECTED',
				'The uploaded file breaks the size limits and was removed'
			);
		}
		res.status(StatusCodes.OK).json({ key, size, ...withPublicUrl(key) });
	});

	const abort = handle('abort', async (req, res) => {
		const prefix = await prefixFor(req);
		const body = bodyOf(req);
		const key = asString(body, 'key', 1024);
		const uploadId = asString(body, 'uploadId', 1024);
		ownedRule(key, prefix);
		const { sdk, client } = await s3();
		try {
			await client.send(
				new sdk.AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId })
			);
		} catch (err) {
			// Already gone is what the caller wanted.
			if (s3ErrorName(err) !== 'NoSuchUpload') throw err;
		}
		res.status(StatusCodes.OK).json({ key });
	});

	const destroy = handle('delete', async (req, res) => {
		const prefix = await prefixFor(req);
		const raw = bodyOf(req).urls;
		if (
			!Array.isArray(raw) ||
			raw.length === 0 ||
			raw.length > MAX_DELETE ||
			raw.some((u) => typeof u !== 'string' || !u)
		) {
			throw badRequest(`"urls" must be an array of 1 to ${MAX_DELETE} URLs`);
		}
		// Every URL must be one of this caller's files; refuse the request rather than delete part of it.
		const keys = [
			...new Set(
				(raw as string[]).map((url) => {
					const key = (keyFromUrl ?? defaultKeyFromUrl)(url);
					if (!key) throw forbiddenKey();
					ownedRule(key, prefix);
					return key;
				})
			)
		];
		const { sdk, client } = await s3();
		const out = await client.send(
			new sdk.DeleteObjectsCommand({
				Bucket: bucket,
				Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true }
			})
		);
		if (out.Errors?.length) {
			log.error('use.media delete:', out.Errors.map((e) => `${e.Key}: ${e.Code}`).join(', '));
			throw new MediaError(StatusCodes.BAD_GATEWAY, 'STORAGE_ERROR', 'Some files were not deleted');
		}
		res.status(StatusCodes.OK).json({ deleted: keys.length });
	});

	return (post) => {
		post('/multipart/presign', presign);
		post('/multipart/signparts', signParts);
		post('/multipart/complete', complete);
		post('/multipart/abort', abort);
		post('/multipart/delete', destroy);
	};
};
