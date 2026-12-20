import type { ErrorRequestHandler } from 'express';
import { StatusCodes } from 'http-status-codes';

import { log } from '#lib/tools/logger.js';

type HttpError = {
	status?: number;
	statusCode?: number;
	message?: string;
	stack?: string;
	expose?: boolean;
};

const statusOf = (err: HttpError): number => {
	const status = Number(err?.status ?? err?.statusCode);
	return Number.isInteger(status) && status >= 400 && status < 600
		? status
		: StatusCodes.INTERNAL_SERVER_ERROR;
};

/**
 * Last handler in the chain: answers any error with `{ error }` and its HTTP status.
 * Client errors (4xx) keep their message; server errors say only "Internal Server Error"
 * unless `showDetails` is on (development), which also adds the stack.
 */
export const jsonErrorHandler =
	(showDetails = false): ErrorRequestHandler =>
	// Express recognises error handlers by their four parameters; keep all four.
	(err: HttpError, _req, res, next) => {
		if (res.headersSent) {
			return next(err);
		}
		const status = statusOf(err);
		if (status >= 500) {
			log.error(err);
		}
		const message = status < 500 || showDetails ? err?.message || 'Error' : 'Internal Server Error';
		res
			.status(status)
			.json({ error: message, ...(showDetails && err?.stack ? { stack: err.stack } : {}) });
	};
