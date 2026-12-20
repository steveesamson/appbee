import isArray from 'lodash/isArray.js';
import raa from '$lib/tools/resolve-asyn-await.js';
import handleError from '$lib/utils/handle-error.js';
import type {
	FindOptions,
	DeleteOptions,
	FindData,
	SqlUpdateOptions,
	AppModel,
	CreateData,
	CreateOptions,
	UpdateData,
	DeleteData,
	ResolveData,
	IncludeMap,
	Params
} from '$lib/types.js';

import {
	cleanDataKey,
	getUniqueKeyChecker,
	hasConditions,
	modelError,
	NOT_FOUND
} from '../common.js';
import type { Knex } from 'knex';
import { StatusCodes } from 'http-status-codes';
import {
	collectionInstance,
	getSQLFinalizer,
	normalizeIncludes,
	prepWhere,
	validOptionsExtractor
} from './sql-common.js';

/** Reads a key from an insert result: knex 3 returns `[{ id: 1 }]` for `returning`, MySQL `[1]`. */
const keyOf = (idKey: string) => (entry: unknown) =>
	entry !== null && typeof entry === 'object' ? (entry as Params)[idKey] : entry;

/** The plain `field: value` conditions of a filter, with operators and lists left out. */
const equalityFields = (query: Params): Params =>
	Object.fromEntries(
		Object.entries(query).filter(
			([key, value]) => cleanDataKey(key) === key.trim() && !isArray(value) && value !== undefined
		)
	);

/** The keys of the rows `query` matches: one at most when it filters on a unique key, as on MongoDB. */
const matchingKeys = async (
	model: AppModel,
	query: Params,
	single: boolean
): Promise<unknown[]> => {
	const idKey = model.insertKey!;
	const { db: matcher } = collectionInstance(model)({ query });
	if (single) {
		matcher.limit(1);
	}
	const rows: Params[] = await matcher.select(`${model.collection}.${idKey}`);
	return rows.map((row) => row[idKey]);
};

export const sqlModel = function (base: Partial<AppModel>): AppModel {
	const _modelName = base.instanceName?.toLowerCase();

	const canReturnDrivers = ['oracledb', 'mssql', 'pg'];

	const derived: AppModel = {
		...base,
		async resolveResult(data: ResolveData, _: IncludeMap): Promise<ResolveData> {
			return data;
		},
		/** Override to add joins or filters to every find: receives the knex query builder. */
		// eslint-disable-next-line @typescript-eslint/no-unused-vars
		pipeline(q: Knex.QueryBuilder): void {},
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
				query
			};
			const finalize = getSQLFinalizer(this as AppModel);
			const db = prepWhere(this as AppModel, expectedOptions);
			return raa(
				finalize(
					{ query: (query ?? {}) as Params, search, includeMap, relaxExclude, beeSkipCount },
					db
				)
			) as FindData<T>;
		},
		async create<T = Params>(options: CreateOptions): Promise<CreateData<T>> {
			const { relaxExclude, includes, data } = options;
			const getValidOptions = validOptionsExtractor(this as AppModel);
			const isMultiple = data && isArray(data);
			const rows: Params[] = (isMultiple ? data : [data]).map((next: Params) =>
				getValidOptions(next)
			);
			const idKey = this.insertKey!;
			const model = this as AppModel;
			const table = (builder: Knex | Knex.Transaction = model.db) => {
				const target = builder(model.collection);
				return model.dbSchema ? target.withSchema(model.dbSchema) : target;
			};

			let ids: unknown[] = [];
			try {
				if (rows.length && rows.every((row) => row[idKey] !== undefined && row[idKey] !== null)) {
					// The caller chose the keys (uuids, natural keys): no need to ask the database.
					await table().insert(isMultiple ? rows : rows[0]);
					ids = rows.map((row) => row[idKey]);
				} else if (canReturnDrivers.includes(this.storeType!)) {
					// knex 3 answers `returning` with row objects ([{ id: 1 }]), not bare values.
					const result: unknown[] = await table().insert(isMultiple ? rows : rows[0], [idKey]);
					ids = (result ?? []).map(keyOf(idKey));
				} else if (isMultiple && rows.length > 1) {
					// MySQL and SQLite report one insert id per statement, so a batch would come
					// back as a single record: insert row by row in one transaction instead.
					ids = await this.db.transaction(async (trx: Knex.Transaction) => {
						const inserted: unknown[] = [];
						for (const row of rows) {
							const [id] = await table(trx).insert(row);
							inserted.push(keyOf(idKey)(id));
						}
						return inserted;
					});
				} else if (rows.length) {
					const result: unknown[] = await table().insert(rows[0]);
					ids = (result ?? []).map(keyOf(idKey));
				}
			} catch (e) {
				// Database errors become results, with 409/400 for constraint violations.
				return handleError(e);
			}
			ids = ids.filter((id) => id !== undefined && id !== null);
			if (ids.length) {
				return this.find!({
					beeSkipCount: true,
					query: { [idKey]: isMultiple ? ids : ids[0] },
					relaxExclude,
					includes,
					limit: ids.length
				});
			}
			return modelError(StatusCodes.INTERNAL_SERVER_ERROR, 'No record was inserted.');
		},
		async update<T = Params>(options: SqlUpdateOptions): Promise<UpdateData<T>> {
			const { query, data, includes, upsert } = options;
			const getValidOptions = validOptionsExtractor(this as AppModel);

			if (!hasConditions(query)) {
				return modelError(StatusCodes.BAD_REQUEST, 'You need a query object to update any model');
			}
			const operators = Object.keys(options).filter((key) => key.startsWith('$'));
			if (operators.length) {
				return modelError(
					StatusCodes.BAD_REQUEST,
					`SQL models do not support update operators (${operators.join(', ')}): put the new values in data.`
				);
			}
			const _data = getValidOptions(data);
			if (!Object.keys(_data).length) {
				return modelError(StatusCodes.BAD_REQUEST, 'There is nothing to update: data is empty.');
			}
			const idKey = this.insertKey!;
			const single = getUniqueKeyChecker(this as AppModel)(query);

			// Collect the matching keys first and re-read by them afterwards. Re-reading with the
			// original filter missed every row whose filtered field the update itself changed
			// (find by email, change the email), and answered 404 for a successful update.
			let ids: unknown[];
			try {
				ids = await matchingKeys(this as AppModel, query, single);
				if (!ids.length) {
					if (upsert) {
						// As on MongoDB: the new row is the filter's equality fields plus data.
						return this.create!({
							data: { ...equalityFields(getValidOptions(query)), ..._data },
							includes
						});
					}
					return modelError(StatusCodes.NOT_FOUND, NOT_FOUND);
				}
				const target = this.db(this.collection);
				if (this.dbSchema) {
					target.withSchema(this.dbSchema);
				}
				await target.whereIn(idKey, ids).update(_data);
			} catch (e) {
				return handleError(e);
			}

			// A filter on a unique key updates one record and answers with that record.
			return this.find!({
				query: { [idKey]: single ? ids[0] : ids },
				beeSkipCount: true,
				includes,
				limit: ids.length
			});
		},
		async destroy<T = Params>(options: DeleteOptions): Promise<DeleteData<T>> {
			const { query } = options;

			if (!hasConditions(query)) {
				return modelError(StatusCodes.BAD_REQUEST, 'You need a query object to delete any model');
			}
			const idKey = this.insertKey!;
			const single = getUniqueKeyChecker(this as AppModel)(query);
			try {
				// Read the records before deleting them, and delete exactly those: the answer is
				// what was removed, as on MongoDB.
				const ids = await matchingKeys(this as AppModel, query, single);
				if (!ids.length) {
					return modelError(StatusCodes.NOT_FOUND, NOT_FOUND);
				}
				const found = await this.find!({
					query: { [idKey]: single ? ids[0] : ids },
					beeSkipCount: true,
					limit: ids.length
				});
				if (found.error) {
					return found as DeleteData<T>;
				}
				const target = this.db(this.collection);
				if (this.dbSchema) {
					target.withSchema(this.dbSchema);
				}
				await target.whereIn(idKey, ids).del();
				return { data: found.data } as DeleteData<T>;
			} catch (e) {
				return handleError(e) as DeleteData<T>;
			}
		}
	} as AppModel;
	return derived;
};
