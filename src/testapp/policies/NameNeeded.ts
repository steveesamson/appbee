import type { Request, Response, NextFunction, PostContext } from "$lib/types.js";
import { StatusCodes } from "http-status-codes";

export default (req: Request, res: Response, next: NextFunction) => {

    const { data:{ username} } = req.context as PostContext;
    if (!username) {
        console.log("Name Needed!!")
        return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Null' });
    }
    next();
};