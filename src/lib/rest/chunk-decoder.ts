import type { Request, Response, NextFunction } from '$lib/types.js';
import qs from 'node:querystring';
import { StatusCodes } from 'http-status-codes';

type ChunkDecoderOptions = {
	isJson: boolean;
	isUrlEncoded: boolean;
	bodyLimit: number;
};

const useChunkDecoder =
	(
		req: Request,
		res: Response,
		next: NextFunction,
		{ isJson, isUrlEncoded, bodyLimit }: ChunkDecoderOptions
	) =>
	() => {
		const declared = Number(req.headers['content-length']);
		if (Number.isFinite(declared) && declared > bodyLimit) {
			res.status(StatusCodes.REQUEST_TOO_LONG).json({ error: 'Request body is too large.' });
			return;
		}

		// Collect raw bytes and decode once at the end: decoding each chunk separately corrupts
		// multi-byte characters that straddle a chunk boundary.
		const chunks: Buffer[] = [];
		let size = 0;
		let aborted = false;

		req
			.on('data', (chk: Buffer | string) => {
				if (aborted) return;
				const buf = typeof chk === 'string' ? Buffer.from(chk) : chk;
				size += buf.length;
				if (size > bodyLimit) {
					aborted = true;
					chunks.length = 0;
					res.status(StatusCodes.REQUEST_TOO_LONG).json({ error: 'Request body is too large.' });
					return;
				}
				chunks.push(buf);
			})
			.on('end', () => {
				if (aborted) return;
				// Kept as sent: a signature is made over these bytes, and the parsed body can't give them back.
				req.rawBody = Buffer.concat(chunks);
				const chunk = req.rawBody.toString('utf8');
				if (isJson && chunk) {
					try {
						req.body = JSON.parse(chunk);
					} catch {
						res.status(StatusCodes.BAD_REQUEST).json({ error: 'Request body is not valid JSON.' });
						return;
					}
					return next();
				}
				if (isUrlEncoded) {
					req.body = { data: qs.decode(chunk) };
					return next();
				}
				req.body = { data: chunk };
				next();
			})
			.on('error', (e: Error) => {
				if (aborted) return;
				aborted = true;
				next(e);
			});
	};

export default useChunkDecoder;
