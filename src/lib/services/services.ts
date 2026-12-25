import { StatusCodes } from 'http-status-codes';
import type {
	AppModel,
	FindOptions,
	Params,
	Service,
	ServiceInput,
	ServiceResult,
	Services,
	ServiceStatus
} from '$lib/types.js';
import { v, x } from '$lib/common/valibot.js';
import { errorMessage } from '$lib/utils/handle-error.js';
import { modelError, NOT_FOUND } from '$lib/utils/model-types/common.js';
import { log } from '$lib/tools/logger.js';
import { createInput, isActive, updateInput } from './service-model.js';

type State = {
	mongo: boolean;
	multiTenant: boolean;
	model: () => AppModel;
	/** Tells the workers to look at a service again. Set once Redis is connected. */
	notify?: (id: string) => Promise<void>;
};
let state: State | undefined;

export const setServices = (next: State | undefined) => {
	state = next;
};
export const setNotifier = (notify: State['notify']) => {
	if (state) state.notify = notify;
};

const current = (): State => {
	if (!state) {
		throw new Error(
			'useServices: set `services` in config/application.ts, and call it after start-up.'
		);
	}
	return state;
};

/** An id from a URL or a queue as the database has it; undefined when it can't be one. */
const toId = (id: unknown) => {
	if (current().mongo) {
		const { output, success } = v.safeParse(x.objectId(), `${id}`);
		return success ? output : undefined;
	}
	const number = Number(id);
	return `${id}`.trim() && Number.isSafeInteger(number) ? number : undefined;
};

export const findService = async (
	id: unknown,
	scope: Params = {}
): Promise<Service | undefined> => {
	const key = toId(id);
	if (key === undefined) return undefined;
	const { data, error } = await current()
		.model()
		.find({ query: { ...scope, id: key } });
	if (error) throw new Error(error);
	return data as Service | undefined;
};

/**
 * Moves a service to another state, only if it is still in one of `from`. It is one statement in
 * the database: a model's update reads first and writes after, so of a stop and a start at the same
 * moment the older could win.
 */
export const transition = async (
	id: unknown,
	from: ServiceStatus[],
	status: ServiceStatus,
	error = ''
): Promise<boolean> => {
	const { mongo, model } = current();
	const { db, collection } = model();
	const key = toId(id);
	const values = { status, error };
	if (mongo) {
		const { matchedCount } = await db
			.collection(collection)
			.updateOne({ _id: key, status: { $in: from } }, { $set: values });
		return matchedCount > 0;
	}
	return (await db(collection).where({ id: key }).whereIn('status', from).update(values)) > 0;
};

const invalid = (issues: Parameters<typeof v.flatten>[0]) =>
	modelError(
		StatusCodes.BAD_REQUEST,
		Object.entries(v.flatten(issues).nested ?? {})
			.map(([key, messages]) => `data.${key}: ${(messages as string[]).join('. ')}`)
			.join('; ') || 'data must be an object.'
	);

const serialize = (values: Params) =>
	current().mongo || values.params === undefined
		? values
		: { ...values, params: JSON.stringify(values.params) };

/**
 * The services of an app or, in a multi-tenant app, of the tenant named, and no other's.
 * Every method answers with a result, as models do: `{ data }`, or `{ error, status }`.
 */
export const useServices = (tenant?: string): Services => {
	const { multiTenant, model } = current();
	if (multiTenant && !tenant) {
		throw new Error(
			'useServices: a multi-tenant app must name the tenant, e.g. useServices(tenant).'
		);
	}
	const scope: Params = multiTenant ? { tenant } : {};

	const tellWorkers = async (id: unknown) => {
		const { notify } = current();
		if (!notify) throw new Error('Redis is not connected yet.');
		await notify(`${id}`);
	};

	/** Runs `work`, and turns what it throws into a result. */
	const attempt = async (work: () => Promise<ServiceResult>): Promise<ServiceResult> => {
		try {
			return await work();
		} catch (e) {
			log.error('services:', errorMessage(e));
			return modelError(
				StatusCodes.SERVICE_UNAVAILABLE,
				'The change could not be completed. Try again.'
			);
		}
	};

	/**
	 * Moves a service from any of `from` to `to`. One already in `done` is left as it is, and the
	 * workers are told again, so repeating a request whose message was lost completes it.
	 */
	const move = (id: unknown, from: ServiceStatus[], to: ServiceStatus, done: ServiceStatus[]) =>
		attempt(async () => {
			const service = await findService(id, scope);
			if (!service) return modelError(StatusCodes.NOT_FOUND, NOT_FOUND);
			// From any of `from`, not only the state just read: a worker may be changing it too.
			if (!done.includes(service.status) && !(await transition(service.id, from, to))) {
				const now = await findService(id, scope);
				if (!now) return modelError(StatusCodes.NOT_FOUND, NOT_FOUND);
				if (!done.includes(now.status)) {
					return modelError(StatusCodes.CONFLICT, `The service is ${now.status}.`);
				}
			}
			await tellWorkers(service.id);
			return { data: await findService(id, scope) };
		});

	return {
		async find(options: FindOptions = {}) {
			const query: Params = { ...options.query, ...scope };
			if (query.id !== undefined && !Array.isArray(query.id)) {
				query.id = toId(query.id);
				if (query.id === undefined) return { data: undefined };
			}
			return model().find({ ...options, query });
		},
		create: (values: ServiceInput, createdBy = '') =>
			attempt(async () => {
				const { success, output, issues } = v.safeParse(createInput, values);
				if (!success) return invalid(issues);
				return model().create({
					data: serialize({
						...output,
						tenant: tenant && multiTenant ? tenant : '',
						status: 'stopped',
						error: '',
						createdAt: new Date().toISOString(),
						createdBy
					})
				});
			}),
		update: (id: unknown, values: Partial<ServiceInput>) =>
			attempt(async () => {
				const { success, output, issues } = v.safeParse(updateInput, values);
				if (!success) return invalid(issues);
				const key = toId(id);
				if (key === undefined) return modelError(StatusCodes.NOT_FOUND, NOT_FOUND);
				const result = await model().update({
					query: { ...scope, id: key },
					data: serialize(output)
				});
				if (isActive(result.data)) await tellWorkers(key);
				return result;
			}),
		remove: (id: unknown) =>
			attempt(async () => {
				const key = toId(id);
				if (key === undefined) return modelError(StatusCodes.NOT_FOUND, NOT_FOUND);
				const result = await model().destroy({ query: { ...scope, id: key } });
				if (!result.error) await tellWorkers(key);
				return result as ServiceResult;
			}),
		start: (id: unknown) => move(id, ['stopped'], 'starting', ['starting', 'running']),
		stop: (id: unknown) => move(id, ['starting', 'running'], 'stopping', ['stopping', 'stopped']),
		disable: (id: unknown) =>
			move(id, ['stopped', 'starting', 'running', 'stopping'], 'disabled', ['disabled']),
		enable: (id: unknown) =>
			move(id, ['disabled'], 'stopped', ['stopped', 'starting', 'running', 'stopping'])
	};
};
