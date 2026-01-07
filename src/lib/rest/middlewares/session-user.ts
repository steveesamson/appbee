import type { Response, NextFunction, Params, Request, RequestHandler, IOSocketRequest } from "$lib/common/types.js";
import { useToken } from "$lib/tools/security.js";

export const decodeToken = async (token: string, req: Request | IOSocketRequest) => {
	if(!token){
		return;
	}
	const { verify } = await useToken();
	const decoded = await verify(token);
	if (decoded) {
		req.currentUser = decoded as any;
	}
}
const patchOnCurrentUser = async (req: Request) => {
	const header = req.headers["authorization"];
	if (header) {
		if (header.startsWith("Bearer ")) {
			const token = header.substring(7);
			await decodeToken(token, req);
		}
	}
}
export const restSessionUser = (): RequestHandler => async (req: Request, res: Response, next: NextFunction) => {
	await patchOnCurrentUser(req);
	next();
};


// export const realtimeSessionUser = () => async (req: Request, _: Response, next: NextFunction) => {
// 	const isHandshake = req._query.sid === undefined;
// 	if (!isHandshake) {
// 		return next();
// 	}
// 	await patchOnCurrentUser(req);
// 	next();
// }
