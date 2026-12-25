import type { NextFunction, Response, Request, Source } from '$lib/types.js';
import { appState } from '$lib/tools/app-state.js';
import { findsTenants, useSource, useTenant } from '$lib/utils/configurer.js';
import { errorMessage } from '$lib/utils/handle-error.js';
import { StatusCodes } from 'http-status-codes';

import { log } from '$lib/tools/logger.js';

/** Finds a tenant through config/tenants.ts, waiting for its connection if it isn't open yet. */
const findTenant = async (tenant: string, req: Request, res: Response, next: NextFunction) => {
	let source: Source | undefined;
	try {
		source = await useTenant(tenant);
	} catch (e) {
		// The tenant may well exist, so this is no 403: the client can try again.
		log.error(errorMessage(e));
		res.status(StatusCodes.SERVICE_UNAVAILABLE).json({ error: 'Tenant unavailable.' });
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

const multiTenancy = (req: Request, res: Response, next: NextFunction): void | Promise<void> => {
	const { context } = req;
	const {
		env: { isMultitenant }
	} = appState();
	if (!isMultitenant) {
		req.source = useSource('core');
		next();
		return;
	}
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
