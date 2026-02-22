import multiTenancy from "./multi-tenancy.js";
import type {  DeleteContext, GetContext,NextFunction, Request, Response, RestMiddleware } from "../types.js";
import { removeUndefined } from "$lib/utils/remove-undefined.js";

const restRouter = () => (req:Request, res: Response, next: NextFunction) => {
	const { method, body = {}, params: _params = {}, query = {} } = req;
	const mtd = method.toLowerCase();
	const params = removeUndefined(_params);
	if (mtd === 'get') {
		const { includes, limit, search = '', offset, orderBy, orderDirection, __client_time, ...rest } = query;
		req.context = { query: rest || {}, params, includes, limit, search, offset, orderBy, orderDirection, __client_time } as GetContext;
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

	req.aware = () => {
		return { io: req.io, source: req.source, context: req.context };
	}
	multiTenancy(req, res, next);
};

export default restRouter;