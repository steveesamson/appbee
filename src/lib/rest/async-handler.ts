import type { RequestHandler as ExpressHandler } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from '#lib/types.js';

/**
 * Wraps a route handler, policy or middleware so a rejected promise reaches Express's error
 * handler through `next(err)`. Express 4 only catches synchronous throws; without this an
 * async handler that fails leaves the request hanging and raises an unhandled rejection.
 */
export const asyncHandler = (fn: RequestHandler): ExpressHandler =>
	function asyncWrapped(rawReq, rawRes, rawNext) {
		// appbee's Request/Response extend Express's; this is the one place they meet.
		const req = rawReq as unknown as Request;
		const res = rawRes as unknown as Response;
		const next = rawNext as unknown as NextFunction;
		try {
			const out = fn(req, res, next);
			if (out && typeof (out as Promise<unknown>).then === 'function') {
				(out as Promise<unknown>).then(undefined, (err: unknown) =>
					next(err ?? new Error('Handler rejected'))
				);
			}
		} catch (err) {
			next(err);
		}
	};
