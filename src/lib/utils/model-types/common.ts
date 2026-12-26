/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
	AppModel,
	CreateData,
	DeleteData,
	FindData,
	Model,
	Params,
	RequestAware,
	UpdateData,
	AfterData,
	PubData,
	DeleteOptions,
	FindOptions,
	CreateOptions,
	UpdateOptions
} from '$lib/types.js';
import capitalize from 'lodash/capitalize.js';
import { getBroadcastPayload, broadcast } from './index.js';
import { v } from '$lib/common/valibot.js';

import { log } from '$lib/tools/logger.js';

/** The model's hook that follows each kind of write. */
const HOOKS = { create: 'postCreate', update: 'postUpdate', destroy: 'postDestroy' } as const;

export const commonModel = (modelName: string, preferredCollection?: string): Model => {
	const instance = capitalize(modelName),
		_modelName = instance.toLowerCase(),
		_collection = preferredCollection ? preferredCollection : _modelName;

	/**
	 * Runs the model's hook, then tells sockets. Callers don't wait for it, and the record is already
	 * written, so an error is logged: thrown, it would be an unhandled rejection and stop the process.
	 */
	const publish = async (
		model: Partial<AppModel>,
		verb: keyof typeof HOOKS,
		{ source, io, context }: RequestAware,
		data: PubData
	): Promise<void> => {
		const dat = Array.isArray(data) ? data : [data];
		const hook = HOOKS[verb];
		try {
			await model[hook]!({ source, io, context }, dat);
		} catch (e) {
			log.error(`${instance}: ${hook} failed:`, e);
		}
		if (!io) return;
		try {
			broadcast(getBroadcastPayload({ data: dat, verb, room: _modelName }), context?.tenant);
			log.debug(`Published ${verb} to ${_modelName}`);
		} catch (e) {
			log.error(`${instance}: broadcasting ${verb} failed:`, e);
		}
	};

	const base: Model = {
		storeType: '',
		collection: _collection,
		instanceName: instance,
		dbSchema: '',
		schema: v.object({}),
		uniqueKeys: ['id'],
		excludes: [],
		includes: [],
		transients: [],
		searchPath: [], //['attachments'] excludes from mclean.
		orderBy: '',
		insertKey: 'id',
		async postCreate(req: RequestAware, data: AfterData): Promise<void> {},
		async postUpdate(req: RequestAware, data: AfterData): Promise<void> {},
		async postDestroy(req: RequestAware, data: AfterData): Promise<void> {},
		async publishCreate(req: RequestAware, data: PubData): Promise<void> {
			await publish(this, 'create', req, data);
		},
		async publishUpdate(req: RequestAware, data: PubData): Promise<void> {
			await publish(this, 'update', req, data);
		},
		async publishDestroy(req: RequestAware, data: PubData): Promise<void> {
			await publish(this, 'destroy', req, data);
		},
		async find<T>(options: FindOptions<T>): Promise<FindData<T>> {
			return { data: undefined, recordCount: 0 };
		},
		async create(_options: CreateOptions): Promise<CreateData> {
			return { data: {} };
		},
		async update(_options: UpdateOptions): Promise<UpdateData> {
			return { data: {} };
		},
		async destroy<T>(_options: DeleteOptions): Promise<DeleteData<T>> {
			return { data: undefined };
		}
	};

	return base;
};

export const getUniqueKeyChecker =
	(context: AppModel) =>
	(options: Params = {}): boolean => {
		return context.uniqueKeys.some(
			(r: string) => Object.keys(options).includes(r) && !Array.isArray(options[r])
		);
	};

/**
 * True when `query` holds at least one defined condition. Update and delete refuse to run
 * without one, so an empty filter can never touch every row in a table.
 */
export const hasConditions = (query?: Params | null): boolean =>
	!!query && typeof query === 'object' && Object.values(query).some((value) => value !== undefined);

/** The default page size of `find`, on SQL and MongoDB alike. Pass `limit: 0` for no limit. */
export const DEFAULT_LIMIT = 1000;

/** The one not-found message of update and destroy, on SQL and MongoDB alike. */
export const NOT_FOUND = 'No matching record was found.';

/** An error result that carries its HTTP status, for the REST handlers to send. */
export const modelError = (status: number, error: string) => ({ error, status });

export const cleanDataKey = (str: string) =>
	str
		.replace(/<>/g, '')
		.replace(/!=/g, '')
		.replace(/>/g, '')
		.replace(/=/g, '')
		.replace(/</g, '')
		.replace(/~/g, '')
		.trim();

export const removeModelExcludes = (context: AppModel) => (datas: Params[] | Params) => {
	const refactor = (data: Params = {}) => {
		context.excludes.forEach((x: string) => delete data[x]);
		return data;
	};
	return Array.isArray(datas) ? datas.map((next: Params) => refactor(next)) : refactor(datas);
};
