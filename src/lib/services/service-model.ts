import cron from 'node-cron';
import type { AppModel, Params, ResolveData, Service, ServiceStatus } from '$lib/types.js';
import { v, x } from '$lib/common/valibot.js';

export const SERVICE_STATUSES = [
	'stopped',
	'starting',
	'running',
	'stopping',
	'disabled'
] as const satisfies readonly ServiceStatus[];

const isTimeZone = (timeZone: string) => {
	if (!timeZone) return true; // the worker's own
	try {
		new Intl.DateTimeFormat('en', { timeZone });
		return true;
	} catch {
		return false;
	}
};

const text = (max: number) => v.pipe(v.string(), v.maxLength(max));
const required = v.pipe(v.string(), v.trim(), v.nonEmpty('A value is required'), v.maxLength(255));

/** What a client may set. Everything else on a service is set by appbee. */
const input = {
	name: required,
	jobName: required,
	cronExpression: v.pipe(
		v.string(),
		v.trim(),
		v.maxLength(255),
		v.check((value) => cron.validate(value), 'Invalid cron expression')
	),
	timeZone: v.pipe(text(64), v.check(isTimeZone, 'Unknown time zone')),
	params: v.record(v.string(), v.any()),
	explanation: v.string()
};

export const createInput = v.object({
	...input,
	timeZone: v.optional(input.timeZone, ''),
	params: v.optional(input.params, {}),
	explanation: v.optional(input.explanation, '')
});
export const updateInput = v.partial(v.object(input));

const parseParams = (row: Params) => {
	if (row && typeof row.params === 'string') {
		row.params = row.params ? JSON.parse(row.params) : {};
	}
	return row;
};

/**
 * The Services model. It lives on `core`, for every tenant. SQL keeps `params` as JSON text, which
 * is read back as an object.
 */
export const serviceModel = (mongo: boolean): Partial<AppModel> => ({
	schema: v.object({
		id: mongo ? x.objectId() : v.number(),
		...input,
		tenant: v.string(),
		status: v.picklist(SERVICE_STATUSES),
		error: v.optional(v.string()),
		createdAt: v.string(),
		createdBy: v.string()
	}) as unknown as AppModel['schema'],
	store: 'core',
	collection: 'services',
	insertKey: 'id',
	uniqueKeys: ['id'],
	searchPath: ['name', 'jobName', 'explanation'],
	async resolveResult(data: ResolveData): Promise<ResolveData> {
		return Array.isArray(data) ? data.map(parseParams) : parseParams(data);
	}
});

/** Whether a service in this state should be on the schedule. */
export const isActive = (service?: Pick<Service, 'status'>) =>
	service?.status === 'running' || service?.status === 'starting';
