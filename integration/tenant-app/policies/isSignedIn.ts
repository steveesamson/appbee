import { StatusCodes } from 'http-status-codes';
import type { NextFunction, Request, Response } from '$lib/types.js';

export default (req: Request, res: Response, next: NextFunction) => {
	if (!req.currentUser) {
		return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Please sign in.' });
	}
	next();
};
