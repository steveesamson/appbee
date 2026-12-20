import type { DataPager, DataPagerOptions } from '$lib/types.js';
import logDebug from './log-debug.js';

import { log as logger } from '$lib/tools/logger.js';

export const useDataPager: DataPager = <T>({
	model,
	params = {},
	includes = 1,
	onPage,
	onError,
	LIMIT = 200,
	debug = false
}: DataPagerOptions<T>) => {
	let offset = 0;
	const log = logDebug(debug);
	const start = async () => {
		const {
			data = [],
			error,
			recordCount = 0
		} = await model.find({ query: params, offset, limit: LIMIT, includes });
		log({ model: model.instanceName, data, error, recordCount, next: offset + LIMIT });
		if (error) {
			// Report the failure instead of passing it off as an empty result; onPage([]) still
			// tells the caller that paging has ended.
			if (onError) {
				onError(error);
			} else {
				logger.error(`DataPager: ${model.instanceName} page at offset ${offset} failed:`, error);
			}
			return onPage([]);
		}
		// Stop once this page reaches the total: with `>` an exact multiple of LIMIT asked for
		// one more, empty, page.
		const nxt = offset + LIMIT >= recordCount ? undefined : start;
		offset += LIMIT;
		onPage(data as T[], nxt);
	};
	return {
		start
	};
};
