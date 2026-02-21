
import type { Request, Response, NextFunction } from "$lib/types.js";

export default (req: Request, res: Response, next: NextFunction) => {
    console.log("[[[ Email or User Needed!! ]]]")
    next();
};