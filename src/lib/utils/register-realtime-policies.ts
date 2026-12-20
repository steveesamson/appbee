import type { Request, Response, RequestHandler } from '#lib/types.js';
import { StatusCodes } from 'http-status-codes';

import { log } from '#lib/tools/logger.js';

/**
 * Runs a route's middleware chain (rest router, middlewares, policies, handlers) for a socket
 * request, following Express semantics: `next()` continues, `next(err)` stops the chain and
 * answers with an error, and a thrown or rejected handler does the same. A policy that rejects
 * by calling `next(err)` must never let the request through.
 */
const registerRealtimePolicies = (policies: RequestHandler[]) => {
	return (req: Request, res: Response) => {
		const routePolicies = [...policies];
		let failed = false;

		const fail = (err: unknown) => {
			if (failed) return;
			failed = true;
			routePolicies.length = 0;
			log.error(err);
			const status =
				(err as { status?: number })?.status ??
				(err as { statusCode?: number })?.statusCode ??
				StatusCodes.INTERNAL_SERVER_ERROR;
			const message = status < 500 && err instanceof Error ? err.message : 'Internal Server Error';
			res.status(status).json({ error: message });
		};

		const next = (err?: unknown) => {
			if (failed) return;
			if (err !== undefined && err !== null && err !== 'route') {
				return fail(err);
			}
			const nxt = routePolicies.shift();
			if (!nxt) return;
			try {
				const out = nxt(req, res, next);
				if (out && typeof (out as Promise<unknown>).then === 'function') {
					(out as Promise<unknown>).then(undefined, fail);
				}
			} catch (e) {
				fail(e);
			}
		};
		next();
	};
};

export default registerRealtimePolicies;
