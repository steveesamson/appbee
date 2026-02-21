
import type { RestHandler } from "$lib/types.js";

const logger:RestHandler = (req, res, next) => {
    console.log(`Requesting: ${req.method}(${req.url}) @ - `, new Date().toDateString());
    next();
}

export default logger;