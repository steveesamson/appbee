import clone from "lodash/cloneDeep.js";
import type { Request, Response, RestHandler } from "$lib/types.js";

const registerRealtimePolicies = (policies: RestHandler[]) => {
    return (req: Request, res: Response) => {
        const routePolicies = clone(policies);
        const next = () => {
            if (routePolicies.length) {
                const nxt: RestHandler = routePolicies.shift()!;
                if(nxt){
                    nxt(req, res, next);
                }
            }
        };
        next();
    };
}

export default registerRealtimePolicies;