import clone from "lodash/cloneDeep.js";
import type { Request, Response, RequestHandler, NextFunction } from "$lib/types.js";

const registerRealtimePolicies = (policies: RequestHandler[]) => {
    return (req: Request, res: Response, n:NextFunction) => {
        const routePolicies = clone(policies);
        const next = () => {
            if (routePolicies.length) {
                const nxt: RequestHandler = routePolicies.shift()!;
                if(nxt){
                    nxt(req, res, next);
                }
            }
        };
        next();
    };
}

export default registerRealtimePolicies;