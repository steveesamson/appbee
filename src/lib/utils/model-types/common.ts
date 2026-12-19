/* eslint-disable @typescript-eslint/no-unused-vars */
import type { AppModel, CreateData, DeleteData, FindData, Model, Params, RequestAware, UpdateData, AfterData, PubData, DeleteOptions, FindOptions, CreateOptions, UpdateOptions } from "$lib/types.js";
import capitalize from "lodash/capitalize.js";
import { getBroadcastPayload, broadcast } from "./index.js";
import { v } from '$lib/common/valibot.js';

import { log } from "$lib/tools/logger.js";

export const commonModel = (modelName: string, preferredCollection?: string): Model => {
	const instance = capitalize(modelName),
		_modelName = instance.toLowerCase(),
		_collection = preferredCollection ? preferredCollection : _modelName;

	const base: Model = {
		storeType: "",
		collection: _collection,
		instanceName: instance,
		dbSchema: "",
		schema: v.object({}),
		uniqueKeys: ["id"],
		excludes: [],
		includes: [],
		transients: [],
		searchPath: [], //['attachments'] excludes from mclean.
		orderBy: "",
		insertKey: "id",
		async postCreate(req: RequestAware, data: AfterData): Promise<void> { },
		async postUpdate(req: RequestAware, data: AfterData): Promise<void> { },
		async postDestroy(req: RequestAware, data: AfterData): Promise<void> { },
		async publishCreate(req: RequestAware, data: PubData): Promise<void> {
			const { source, io, context } = req;
			const dat = Array.isArray(data) ? data : [data];
			await this.postCreate!({ source, io, context }, dat);
			if (io) {
				const payload = getBroadcastPayload({ data: dat, verb: "create", room: _modelName });
				broadcast(payload, context?.tenant);
				log.debug("PublishCreate to %s", _modelName);
			}
		},
		async publishUpdate(req: RequestAware, data: PubData): Promise<void> {
			const { source, io, context } = req;
			const dat = Array.isArray(data) ? data : [data];
			await this.postUpdate!({ source, io, context }, dat);
			if (io) {
				const payload = getBroadcastPayload({ data: dat, verb: "update", room: _modelName });
				broadcast(payload, context?.tenant);
				log.debug("PublishUpdate to %s", _modelName);
			}
		},
		async publishDestroy(req: RequestAware, data: PubData): Promise<void> {
			const { source, io, context } = req;
			const dat = Array.isArray(data) ? data : [data];

			await this.postDestroy!({ source, io, context }, dat);
			if (io) {
				const payload = getBroadcastPayload({ data: dat, verb: "destroy", room: _modelName });
				broadcast(payload, context?.tenant);
				log.debug("PublishDestroy to %s", _modelName);
			}
		},
		async find<T = any>(options: FindOptions<T>): Promise<FindData<T>> {
			return { data: undefined, recordCount: 0 };
		},
		async create<T = any>(options: CreateOptions): Promise<CreateData> {
			return { data: {} };
		},
		async update<T = any>(options: UpdateOptions): Promise<UpdateData> {
			return { data: {} };
		},
		async destroy<T = any>(options: DeleteOptions): Promise<DeleteData<T>> {
			return { data: undefined };
		},
	};

	return base;
};

export const getUniqueKeyChecker = (context: AppModel) => (options: Params = {}): boolean => {
	return context.uniqueKeys.some((r: string) => Object.keys(options).includes(r) && !Array.isArray(options[r]));
};

/**
 * True when `query` holds at least one defined condition. Update and delete refuse to run
 * without one, so an empty filter can never touch every row in a table.
 */
export const hasConditions = (query?: Params | null): boolean =>
    !!query && typeof query === "object" && Object.values(query).some((value) => value !== undefined);

/** The default page size of `find`, on SQL and MongoDB alike. Pass `limit: 0` for no limit. */
export const DEFAULT_LIMIT = 1000;

/** The one not-found message of update and destroy, on SQL and MongoDB alike. */
export const NOT_FOUND = "No matching record was found.";

/** An error result that carries its HTTP status, for the REST handlers to send. */
export const modelError = (status: number, error: string) => ({ error, status });

export const cleanDataKey = (str: string) =>
	str
		.replace(/<>/g, "")
		.replace(/!=/g, "")
		.replace(/>/g, "")
		.replace(/=/g, "")
		.replace(/</g, "")
		.replace(/~/g, "")
		.trim();

export const removeModelExcludes = (context: AppModel) => (datas: Params[] | Params) => {
	const refactor = (data: Params = {}) => {
		context.excludes.forEach((x: string) => delete data[x]);
		return data;
	};
	return Array.isArray(datas) ? datas.map((next: Params) => refactor(next)) : refactor(datas);
};

