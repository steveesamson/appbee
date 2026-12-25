import type { Params } from '../types.js';

import { log } from '$lib/tools/logger.js';

type Debuggable = (line: Params | string) => void;

const logDebug =
	(debug: boolean): Debuggable =>
	(logLine: Params | string): void => {
		if (debug) {
			log.info(JSON.stringify(logLine, null, 2));
		}
	};

export default logDebug;
