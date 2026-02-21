import { StatusCodes } from "http-status-codes";
import type { Request, Response } from "$lib/types.js";

export default (req: Request, res: Response): void => {

    console.error("Unauthorized Access to " + req.url);
    res.status(StatusCodes.UNAUTHORIZED).json({ error: "Unauthorized" });
};