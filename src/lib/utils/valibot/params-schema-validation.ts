import type { Request,  Response,  NextFunction,  DeleteContext,PutContext, GetContext, RestMiddleware } from "$lib/types.js";
import { v } from '$lib/common/valibot.js';
import { useUnwrap } from "$lib/utils/unwrapper.js";
import type { Base } from "$lib/utils/valibot/schema.js";
import { StatusCodes } from "http-status-codes";

export const validateParams = <T extends Base>(schema: T): RestMiddleware => {

    return (req: Request, res: Response, next: NextFunction) => {


        // const { context = {} } = req;
        const { params = {} } = req.context as GetContext | DeleteContext | PutContext;
        const { nuInput, unWrap } = useUnwrap(params);
        const { issues, output, success } = v.safeParse(schema, nuInput);
        if (success) {
            req.context.params = unWrap(output);
            next();
        } else {
            const error = v.flatten(issues);
            const errorArray: string[] = [];
            if ('root' in error) {
                errorArray.push(error.root!.join(". "));
            }
            if ('nested' in error) {
                for (const [k, v] of Object.entries(error.nested!)) {
                    errorArray.push(`${k}: ${v?.join(". ")}`);
                }
            }
            const eStr = errorArray.join("; ");
            res.status(StatusCodes.BAD_REQUEST).json({ error: eStr });
        }
    }

};

