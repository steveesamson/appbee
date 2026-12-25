import { match } from 'path-to-regexp';
import type { HTTP_METHODS, IORequest, Params, Request, Response } from '$lib/types.js';
import { StatusCodes } from 'http-status-codes';

import { log } from '$lib/tools/logger.js';

const ioRouter = async ({ req, method, cb, socket, ioRoutes }: IORequest) => {
	const reply = typeof cb === 'function' ? cb : () => {};

	const mtd = `${method}`.toLowerCase() as HTTP_METHODS;
	let statusCode: number = StatusCodes.OK;
	const res = {
		json(body: Params) {
			reply({ status: statusCode, ...body });
		},
		status(stat: number) {
			statusCode = stat;
			return res;
		},
		send(data: string) {
			reply({ status: statusCode, data });
		},
		error(error: string) {
			reply({ status: statusCode, error });
		}
	};

	const routes = ioRoutes[mtd];
	if (!routes) {
		return res.status(StatusCodes.METHOD_NOT_ALLOWED).error('Method Not Allowed');
	}
	if (typeof req.path !== 'string' || !req.path) {
		return res.status(StatusCodes.BAD_REQUEST).error('A request path is required');
	}

	req.io = socket;
	req.url = req.path;

	// The message's `body` is the request body, as an HTTP client would send it: { data: record }.
	const { body, path } = req;
	const parts = path.split(/\?/);
	if (parts.length > 1) {
		const _path = parts[0];
		req.path = _path;
		const searchParams = new URLSearchParams(parts[1]);
		req.query = Object.fromEntries(searchParams.entries());
	}

	delete req.body;
	req.method = mtd;
	if (['post', 'put', 'patch'].includes(mtd)) {
		req.body = body;
	}

	const url = Object.keys(routes).find((p: string) => {
		const sanitised = p
			.split('/')
			.map((s: string) => (!s ? '' : s.includes('?') ? `{/${s.replace('?', '')}}` : `/${s}`))
			.join('');
		const testFn = match(sanitised);
		const detail = testFn(req.path);
		if (detail) {
			req.params = { ...detail.params };
		}
		return !!detail;
	});

	if (!url || !url.trim()) {
		return res.status(StatusCodes.NOT_FOUND).error('Not Found');
	}

	try {
		await routes[url](req as unknown as Request, res as unknown as Response);
	} catch (e) {
		log.error(e);
		res.status(StatusCodes.INTERNAL_SERVER_ERROR).error('Internal Server Error');
	}
};

export default ioRouter;
