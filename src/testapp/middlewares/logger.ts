import type { RequestHandler } from "$lib/types.js";
import { log } from "$lib/tools/logger.js";

const logger: RequestHandler = (req, res, next) => {
    log.info(`Requesting: ${req.method}(${req.url}) @ - `, new Date().toDateString());
    next?.();
}

export default logger;
