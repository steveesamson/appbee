import type { Job, Params, RequestAware } from '$lib/types.js';

export type Run = { params: Params; req?: RequestAware };

/** Shared by the processes under test, which are copies of appbee's modules in one process. */
const shared = globalThis as unknown as { serviceRuns?: Run[] };

export const record: Job = (params, req) => {
	(shared.serviceRuns ??= []).push({ params, req });
	if (params.fail) throw new Error('failed on purpose');
};

declare global {
	interface Jobs {
		record: Job;
	}
}
