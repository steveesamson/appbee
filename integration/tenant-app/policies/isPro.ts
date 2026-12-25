import { StatusCodes } from 'http-status-codes';
import type { NextFunction, Request, Response } from '$lib/types.js';
import { useSecurity } from '$lib/tools/security.js';
import type { TenantSettings } from '../config/tenants.js';

export default (req: Request, res: Response, next: NextFunction) => {
	const { plan } = useSecurity<TenantSettings>(req.context.tenant);
	if (plan !== 'pro') {
		return res.status(StatusCodes.FORBIDDEN).json({ error: 'This needs the pro plan.' });
	}
	next();
};
