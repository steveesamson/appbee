import type { Params, FindOptions, DeleteOptions, AppModel, FindData, CreateOptions, CreateData, MongoUpdateOptions, MongoUpdateType, UpdateData, DeleteData, ResolveData, IncludeMap } from "$lib/types.js";
import raa from "$lib/tools/resolve-asyn-await.js";
import handleError from "$lib/utils/handle-error.js";
import {
	prepWhere,
	getMongoParams,
	getMongoFinalizer,
	normalizeIncludes,
	validOptionsExtractor,
} from "./mongo-common.js";
import { getUniqueKeyChecker, hasConditions, modelError } from "../common.js";
import { StatusCodes } from "http-status-codes";

const mongoDBModel = function (base: Partial<AppModel>): AppModel {
	const _modelName = base.instanceName?.toLowerCase();

	const derived: AppModel = {
		...base,
		// eslint-disable-next-line @typescript-eslint/no-unused-vars
		async resolveResult(data: ResolveData, includeMap: IncludeMap): Promise<ResolveData> {
			return data;
		},
		pipeline() {
			return [];
		},
		async find<T = Params>(options: FindOptions): Promise<FindData<T>> {
			const {
				includes: includeString = 1,
				offset,
				limit,
				orderBy,
				orderDirection,
				search,
				beeSkipCount,
				relaxExclude = false,
				query
			} = options;
			const includeMap = normalizeIncludes(`${includeString}`, this);
			const includes = includeMap[_modelName!];

			const expectedOptions: FindOptions = {
				includes,
				offset,
				limit,
				orderBy,
				orderDirection,
				search,
				relaxExclude,
				query,
			};

			const { cursor } = prepWhere(this, expectedOptions);

			const finalize = getMongoFinalizer(this);
			return raa(finalize({ query: query as Params, relaxExclude, beeSkipCount, includeMap }, cursor)) as FindData<T>;
		},
		async create<T = Params>(options: CreateOptions): Promise<CreateData<T>> {
			const extractOptions = validOptionsExtractor(this);
			const { relaxExclude = false, includes, data } = options;

			// const payload = data;
			const isMultiple = data && Array.isArray(data);

			const validOptions = isMultiple ? data.map((next: Params) => extractOptions(next)) : extractOptions(data);

			const collection = this.db.collection(this.collection);

			const insertOperation = isMultiple ? "insertMany" : "insertOne";

			let res;
			try {
				res = await collection[insertOperation](validOptions);
			} catch (e) {
				// Database errors become results, with 409 for duplicate keys.
				return handleError(e);
			}


			const idKey = this.insertKey;
			if (res.acknowledged) {
				const query = isMultiple
					? { beeSkipCount: true, query: { [idKey!]: Object.values(res.insertedIds) }, relaxExclude, includes }
					: { beeSkipCount: true, query: { [idKey!]: res.insertedId }, relaxExclude, includes };
				return this.find(query);
			}
			return modelError(StatusCodes.INTERNAL_SERVER_ERROR, "No record was inserted.");
		},
		async update<T = Params>(options: MongoUpdateOptions): Promise<UpdateData<T>> {
			const { query, upsert, includes, data, ...rest } = options;

			if (!hasConditions(query)) {
				return modelError(StatusCodes.BAD_REQUEST, "You need a query object to update any model");
			}
			const extractOptions = validOptionsExtractor(this);
			const hasKey = getUniqueKeyChecker(this);

			// const arg = query;
			const qry = extractOptions(query);
			const conditions = getMongoParams(qry);

			let actions = {};
			if (data) {
				const _data = extractOptions(data);
				actions = { $set: _data };
			} else {
				for (const [key, val] of Object.entries(rest)) {
					rest[key as MongoUpdateType] = extractOptions(val);
				}
				actions = rest;
			}
			const collection = this.db.collection(this.collection);
			const isSingle = hasKey(query);
			const updateOperation = isSingle ? "updateOne" : "updateMany";

			let outcome;
			let ids: unknown[];
			try {
				// Collect the matching ids first and re-read by them afterwards: re-reading with the
				// original filter missed records whose filtered field the update changed.
				const matched: Params[] = await collection
					.find(conditions, { projection: { _id: 1 }, ...(isSingle ? { limit: 1 } : {}) })
					.toArray();
				ids = matched.map((doc) => doc._id);
				outcome = await collection[updateOperation](
					conditions,
					{ ...actions },
					{ upsert },
				);
			} catch (e) {
				return handleError(e);
			}
			const { matchedCount, modifiedCount, upsertedCount, upsertedId } = outcome;
			if (upsertedId !== undefined && upsertedId !== null) {
				ids.push(upsertedId);
			}
			// A matched record whose values were already current counts as updated: check what
			// matched, not only what changed.
			const touched = (matchedCount ?? modifiedCount ?? 0) + (upsertedCount ?? 0);
			if (!touched || !ids.length) {
				return modelError(StatusCodes.NOT_FOUND, "No, record was updated.");
			}
			return this.find({ query: { id: isSingle && ids.length === 1 ? ids[0] : ids }, beeSkipCount: true, includes });
		},
		async destroy<T = Params>(options: DeleteOptions): Promise<DeleteData<T>> {
			const { query } = options;

			if (!hasConditions(query)) {
				return modelError(StatusCodes.BAD_REQUEST, "You need a query object to delete any model");
			}
			const hasKey = getUniqueKeyChecker(this);
			const extractOptions = validOptionsExtractor(this);

			const args = extractOptions(query);
			const qry = getMongoParams(args);
			const collection = this.db.collection(this.collection);
			const isSingle = hasKey(query);

			const deleteOperation = isSingle ? "deleteOne" : "deleteMany";
			let deletedCount;
			try {
				({ deletedCount } = await collection[deleteOperation](qry));
			} catch (e) {
				return handleError(e) as DeleteData<T>;
			}
			return (deletedCount ? { data: query } : modelError(StatusCodes.NOT_FOUND, "No, record was deleted")) as DeleteData<T>;
		},
	} as AppModel;

	return derived;
};

export { mongoDBModel };
