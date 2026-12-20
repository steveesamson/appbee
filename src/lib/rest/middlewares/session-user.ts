import type { IOSocketRequest, Params, Request, Response, NextFunction } from '$lib/types.js';
import { useToken } from '$lib/tools/security.js';
import multiTenancy from '../multi-tenancy.js';

export const decodeToken = async (token: string, req: Request | IOSocketRequest) => {
	if (!token) {
		return;
	}
	const { verify } = await useToken();
	const decoded = await verify(token);
	if (decoded) {
		// The token's claims; a token signed with a plain string has no tenant.
		const user = decoded as Params;
		req.currentUser = user;
		if (req.context) {
			req.context.tenant = user.tenant ?? '';
		} else {
			req.context = { tenant: user.tenant ?? '' };
		}
	}
};
const patchOnCurrentUser = async (req: Request) => {
	const header = req.headers['authorization'];
	if (header) {
		if (header.startsWith('Bearer ')) {
			const token = header.substring(7);
			await decodeToken(token, req);
		}
	}
};
export const restSessionUser = async (req: Request, res: Response, next: NextFunction) => {
	await patchOnCurrentUser(req);
	multiTenancy(req, res, next);
};

// export const realtimeSessionUser = () => async (req: Request, _: Response, next: NextFunction) => {
// 	const isHandshake = req._query.sid === undefined;
// 	if (!isHandshake) {
// 		return next();
// 	}
// 	await patchOnCurrentUser(req);
// 	next();
// }
