import isArray from "lodash/isArray.js";
import raa from "$lib/tools/resolve-asyn-await.js";
import handleError from "$lib/utils/handle-error.js";
import type { FindOptions, DeleteOptions, FindData, SqlUpdateOptions, AppModel, CreateData, CreateOptions, UpdateData, DeleteData, ResolveData, IncludeMap, Params } from "$lib/types.js";

import { getUniqueKeyChecker, hasConditions, modelError } from "../common.js";
import { StatusCodes } from "http-status-codes";
import {
	collectionInstance,
	getSQLFinalizer,
	normalizeIncludes,
	prepWhere,
	validOptionsExtractor,
} from "./sql-common.js";


export const sqlModel = function (base: Partial<AppModel>): AppModel {
	const _modelName = base.instanceName?.toLowerCase();

	const canReturnDrivers = ["oracledb", "mssql", "pg"];

	const derived: AppModel = {
		...base,
		// eslint-disable-next-line @typescript-eslint/no-unused-vars
		async resolveResult(data: ResolveData, _: IncludeMap): Promise<ResolveData> {
			return data;
		},
		async find<T = Params>(options: FindOptions<T>): Promise<FindData<T>> {
			const {
				includes: includeString = 1,
				offset,
				limit,
				orderBy,
				orderDirection,
				relaxExclude = false,
				search,
				beeSkipCount,
				query
			} = options;
			const includeMap = normalizeIncludes(`${includeString}`, this as AppModel);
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
			const finalize = getSQLFinalizer(this as AppModel);
			const db = prepWhere(this as AppModel, expectedOptions);
			return raa(finalize({ query, search, includeMap, relaxExclude, beeSkipCount }, db)) as FindData<T>;
		},
		async create<T = Params>(options: CreateOptions): Promise<CreateData<T>> {
			const { relaxExclude, includes, data } = options;
			const getValidOptions = validOptionsExtractor(this as AppModel);
			const isMultiple = data && isArray(data);

			const _data = isMultiple ? data.map((next: Params) => getValidOptions(next)) : getValidOptions(data);

			const idKey = this.insertKey!;
			let result;
			try {
				result = await this.db(this.collection).insert(
					_data,
					canReturnDrivers.includes(this.storeType!) ? [idKey] : null,
				);
			} catch (e) {
				// Database errors become results, with 409/400 for constraint violations.
				return handleError(e);
			}
			if (result?.length) {
				return isMultiple
					? this.find!({ beeSkipCount: true, query: { [idKey]: [...result] }, relaxExclude, includes })
					: this.find!({ beeSkipCount: true, query: { [idKey]: result[0] }, relaxExclude, includes });
			}
			return modelError(StatusCodes.INTERNAL_SERVER_ERROR, "No record was inserted.");
		},
		async update<T = Params>(options: SqlUpdateOptions): Promise<UpdateData<T>> {
			const { query, data, includes } = options;
			const getCollection = collectionInstance(this as AppModel);
			const getValidOptions = validOptionsExtractor(this as AppModel);

			if (!hasConditions(query)) {
				return modelError(StatusCodes.BAD_REQUEST, "You need a query object to update any model");
			}
			const idKey = this.insertKey!;
			const _data = getValidOptions(data);

			// Collect the matching keys first and re-read by them afterwards. Re-reading with the
			// original filter missed every row whose filtered field the update itself changed
			// (find by email, change the email), and answered 404 for a successful update.
			let ids: unknown[];
			try {
				const { db: matcher } = getCollection({ query });
				const rows: Params[] = await matcher.select(`${this.collection}.${idKey}`);
				ids = rows.map((row) => row[idKey]);
				if (!ids.length) {
					return modelError(StatusCodes.NOT_FOUND, "No matching record was found.");
				}
				const target = this.db(this.collection);
				if (this.dbSchema) {
					target.withSchema(this.dbSchema);
				}
				await target.whereIn(idKey, ids).update(_data, canReturnDrivers.includes(this.storeType!) ? [idKey] : null);
			} catch (e) {
				return handleError(e);
			}

			// A filter on a unique key updates one record and answers with that record.
			const single = getUniqueKeyChecker(this as AppModel)(query) && ids.length === 1;
			return this.find!({ query: { [idKey]: single ? ids[0] : ids }, beeSkipCount: true, includes });
		},
		async destroy<T = Params>(options: DeleteOptions): Promise<DeleteData<T>> {
			const { query } = options;

			if (!hasConditions(query)) {
				return modelError(StatusCodes.BAD_REQUEST, "You need a query object to delete any model");
			}
			const getCollection = collectionInstance(this as AppModel);
			const { db } = getCollection({ query });
			const idKey = this.insertKey!;
			return raa(db.del([idKey], { includeTriggerModifications: true })) as DeleteData<T>;
		},
	} as AppModel;
	return derived;
};


