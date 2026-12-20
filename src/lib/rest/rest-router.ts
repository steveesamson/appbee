import type { Request as RawReq, Response as RawRes, NextFunction as RawNext } from 'express';
// import multiTenancy from "./multi-tenancy.js";
import { restSessionUser } from './middlewares/session-user.js';
import type { DeleteContext, GetContext, Request, Response, NextFunction } from '../types.js';
import { removeUndefined } from '$lib/utils/remove-undefined.js';

const restRouter = () => (_req: RawReq, _res: RawRes, _next: RawNext) => {
	const { method, body = {}, params: _params = {}, query = {} } = _req;
	const mtd = method.toLowerCase();
	const params = removeUndefined(_params);

	// one-time-cast
	const req = _req as unknown as Request;
	const res = _res as unknown as Response;
	const next = _next as unknown as NextFunction;
	if (mtd === 'get') {
		const {
			includes,
			limit,
			search = '',
			offset,
			orderBy,
			orderDirection,
			__client_time,
			...rest
		} = query;
		(req as Request).context = {
			query: rest || {},
			params,
			includes,
			limit,
			search,
			offset,
			orderBy,
			orderDirection,
			__client_time
		} as GetContext;
	}
	if (mtd === 'delete') {
		const { __client_time, ...rest } = query;
		req.context = { params, query: rest, __client_time } as DeleteContext;
	}
	if (mtd === 'post') {
		req.context = { ...body, params };
	}
	if (['put', 'patch'].includes(mtd)) {
		req.context = { ...body, params, query };
	}

	// The tenant decides which database a request reaches, so it may only come from a verified
	// token (see decodeToken). Never trust one supplied in the body or query.
	delete (req.context as { tenant?: string }).tenant;
	delete req.currentUser;

	req.aware = () => {
		return { io: req.io, source: req.source, context: req.context };
	};
	restSessionUser(req, res, next).catch(next);
};

export default restRouter;
