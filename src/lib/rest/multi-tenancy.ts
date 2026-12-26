import type { NextFunction, Response, Request, Source } from '$lib/types.js';
import { appState } from '$lib/tools/app-state.js';
import {
	findsTenants,
	identifiesTenants,
	identifyTenant,
	useSource,
	useTenant
} from '$lib/utils/configurer.js';
import { errorMessage } from '$lib/utils/handle-error.js';
import { StatusCodes } from 'http-status-codes';

import { log } from '$lib/tools/logger.js';

/** The tenant may well exist, so a failed lookup is no 403: the client can try again. */
const unavailable = (e: unknown, res: Response) => {
	log.error(errorMessage(e));
	res.status(StatusCodes.SERVICE_UNAVAILABLE).json({ error: 'Tenant unavailable.' });
};

/** Finds a tenant through config/tenants.ts, waiting for its connection if it isn't open yet. */
const findTenant = async (tenant: string, req: Request, res: Response, next: NextFunction) => {
	let source: Source | undefined;
	try {
		source = await useTenant(tenant);
	} catch (e) {
		unavailable(e, res);
		return;
	}
	proceed(source, req, res, next);
};

const proceed = (
	source: Source | undefined,
	req: Request,
	res: Response,
	next: NextFunction
): void => {
	if (!source) {
		res.status(StatusCodes.FORBIDDEN).json({ error: 'Unknown tenant.' });
		return;
	}
	req.source = source;
	next();
};

/**
 * Lets config/tenants.ts name the request's tenant from its hostname. That only picks the database:
 * it never sets `currentUser`, and a token that is not for this tenant is refused.
 */
const identifyFirst = async (req: Request, res: Response, next: NextFunction) => {
	let named: string | false | undefined;
	try {
		named = await identifyTenant((req.hostname ?? '').toLowerCase());
	} catch (e) {
		unavailable(e, res);
		return;
	}
	if (named === false) {
		res.status(StatusCodes.FORBIDDEN).json({ error: 'Unknown tenant.' });
		return;
	}
	if (named !== undefined) {
		if (req.currentUser && req.context.tenant !== named) {
			res.status(StatusCodes.FORBIDDEN).json({ error: 'This token is for another tenant.' });
			return;
		}
		req.context.tenant = named;
	}
	return openTenant(req, res, next);
};

const multiTenancy = (req: Request, res: Response, next: NextFunction): void | Promise<void> => {
	const {
		env: { isMultitenant }
	} = appState();
	if (!isMultitenant) {
		req.source = useSource('core');
		next();
		return;
	}
	return identifiesTenants() ? identifyFirst(req, res, next) : openTenant(req, res, next);
};

/** Gives the request the connection of the tenant in its context. */
const openTenant = (req: Request, res: Response, next: NextFunction): void | Promise<void> => {
	const { context } = req;
	if (!context.tenant) {
		res
			.status(StatusCodes.UNAUTHORIZED)
			.json({ error: 'Unable to determine tenant in a multi tenant env.' });
		return;
	}
	if (findsTenants()) {
		return findTenant(context.tenant, req, res, next);
	}
	proceed(useSource(context.tenant), req, res, next);
};

export default multiTenancy;
