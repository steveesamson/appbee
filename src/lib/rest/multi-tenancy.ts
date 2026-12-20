import type { NextFunction, Response, Request } from '#lib/types.js';
import { appState } from '#lib/tools/app-state.js';
import { useSource } from '#lib/utils/configurer.js';
import { StatusCodes } from 'http-status-codes';

const multiTenancy = (req: Request, res: Response, next: NextFunction) => {
	const { context } = req;
	const {
		env: { isMultitenant }
	} = appState();
	if (isMultitenant) {
		if (!context.tenant) {
			res
				.status(StatusCodes.UNAUTHORIZED)
				.json({ error: 'Unable to determine tenant in a multi tenant env.' });
			return;
		}
		const source = useSource(context.tenant);
		if (!source) {
			res.status(StatusCodes.FORBIDDEN).json({ error: 'Unknown tenant.' });
			return;
		}
		req.source = source;
		next();
	} else {
		req.source = useSource('core');
		next();
	}
};

export default multiTenancy;
