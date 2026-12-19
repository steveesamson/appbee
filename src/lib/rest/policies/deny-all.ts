import { StatusCodes } from "http-status-codes";
import type { Request, Response } from "$lib/types.js";

import { log } from "$lib/tools/logger.js";

export default (req: Request, res: Response): void => {

    log.error("Forbidden access to " + req.url);
    // denyAll refuses everyone, signed in or not, so this is 403 Forbidden: 401 would tell
    // clients to sign in and retry, which can never succeed.
    res.status(StatusCodes.FORBIDDEN).json({ error: "Forbidden" });
};