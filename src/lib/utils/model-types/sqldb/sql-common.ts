/* eslint-disable @typescript-eslint/no-explicit-any */
import isArray from 'lodash/isArray.js';

import type {
	FindOptions,
	AppModel,
	Params,
	DbFinalizer,
	FindData,
	SqlPipeline
} from '#lib/types.js';
import {
	cleanDataKey,
	DEFAULT_LIMIT,
	getUniqueKeyChecker,
	removeModelExcludes
} from '../common.js';

const operatorsMap: Params<string> = {
	'>': '>',
	'>=': '>=',
	'<': '<',
	'<=': '<=',
	'<>': '!=',
	'!=': '!='
};

export const getOperator = (ostring: string) => {
	const trimmedString = ostring.trim();
	const field = cleanDataKey(trimmedString);
	const operatorKey = trimmedString.replace(field, '').trim();
	const operator = operatorsMap[operatorKey];
	return { field, operator, operatorKey };
};

/**
 * Counts the rows `db` would return. The subquery selects only the key, so columns a
 * `pipeline` join brings in can neither collide nor slow the count down.
 */
export const getRowCounter =
	(context: AppModel) =>
	(db: any): Promise<Params> => {
		const { collection, insertKey } = context;
		if (insertKey && typeof db.clearSelect === 'function') {
			db.clearSelect().clearOrder().select(`${collection}.${insertKey}`);
		}
		return context
			.db(collection)
			.count(`sub.${insertKey || '*'} as recordCount`)
			.from(db.as('sub'))
			.first();
	};

/** Runs the model's SQL `pipeline(q)` hook, if it has one, on a find's query builder. */
export const applySqlPipeline = (context: AppModel, db: any) => {
	if (typeof context.pipeline === 'function') {
		(context.pipeline as SqlPipeline).call(context, db);
	}
	return db;
};

/**
 * Turns `includes` ("name,email", a list, "*" or 1) into qualified columns. Unqualified names
 * belong to the model's table, `*` becomes `table.*` (so a joined table's `id` cannot replace
 * the record's own), and a column list always carries the key, as MongoDB's always has `_id`.
 */
export const toSqlProjection = (includes: unknown, table: string, key = 'id'): string[] => {
	const all = `${table}.*`;
	const list = (Array.isArray(includes) ? includes : `${includes ?? ''}`.split(','))
		.map((name: unknown) => `${name}`.trim())
		.filter((name: string) => !!name && name !== '1');
	if (!list.length) {
		return [all];
	}
	const columns = list.map((name: string) =>
		name === '*' ? all : name.includes('.') ? name : `${table}.${name}`
	);
	if (!columns.includes(all) && !columns.includes(`${table}.${key}`)) {
		columns.unshift(`${table}.${key}`);
	}
	return [...new Set(columns)];
};

export const normalizeIncludes = (includes = '', context: AppModel): Params<string> => {
	const modelName = context.instanceName?.toLowerCase();

	if (includes === '1') return { [modelName]: '*' };

	return includes.length > 0
		? includes.split('|').reduce((acc: Params, next: string) => {
				let strip = `${next.trim()}`;
				strip = strip.indexOf(':') > 0 ? strip : `${modelName}:${strip}`;
				const [model, incls = '*'] = strip.split(':').map((r) => r.trim());
				acc[model] = incls;
				if (model === modelName && context.includes?.length) {
					acc[model] = `${incls},${context.includes.join(',')}`;
				}
				return acc;
			}, {})
		: { [modelName]: '*' };
};
export const getWheres = (db: any, modelName: string, opts: Params) => {
	for (const [key, val] of Object.entries(opts)) {
		const { operator, operatorKey, field } = getOperator(key);

		if (operator) {
			db.where(`${modelName}.${field}`, operator, val);
		} else if (operatorKey === '~') {
			// "Not in": a single value is a list of one, as on MongoDB.
			db.whereNotIn(`${modelName}.${field}`, isArray(val) ? val : [val]);
		} else if (isArray(val)) {
			db.whereIn(`${modelName}.${field}`, val);
		} else {
			db.where(`${modelName}.${field}`, val);
		}
	}
};

/** A `LIKE` pattern that matches `term` literally anywhere, with `!` as the escape character. */
export const toLikePattern = (term: string, storeType = '') => {
	let escaped = term.replace(/[!%_]/g, '!$&');
	if (storeType === 'mssql') {
		// SQL Server also reads [...] as a character class.
		escaped = escaped.replace(/\[/g, '![');
	}
	return `%${escaped}%`;
};

/**
 * Adds the search clause as one parenthesised group, matching any term on any search path
 * (as the MongoDB model does): `(path1 LIKE t1 OR path2 LIKE t1 OR path1 LIKE t2 ...)`.
 * Without the grouping, a bare OR would combine with the query's other filters and return
 * rows those filters were meant to exclude. Matching ignores case and treats `%` and `_` in
 * the terms literally, as MongoDB's escaped, case-insensitive regex does.
 */
export const prepSearch = (
	searchStrings: string,
	_searchPaths: string[],
	db: any,
	modelName: string,
	storeType = ''
) => {
	const searchParams = `${searchStrings}`.split(/\s+/).filter((s: string) => !!s);
	const searchPaths: string[] = [..._searchPaths];
	if (!searchParams.length || !searchPaths.length) {
		return;
	}
	const isPg = storeType === 'pg';
	const clause = isPg ? "?? ILIKE ? ESCAPE '!'" : "LOWER(??) LIKE ? ESCAPE '!'";
	db.where(function (this: any) {
		for (const sstr of searchParams) {
			const pattern = toLikePattern(isPg ? sstr : sstr.toLowerCase(), storeType);
			for (const attr of searchPaths) {
				this.orWhereRaw(clause, [
					attr.indexOf('.') === -1 ? `${modelName}.${attr}` : attr,
					pattern
				]);
			}
		}
	});
};
export const collectionInstance = (context: AppModel) => (options: Params) => {
	//withSchema
	const { query, search } = options;
	const modelName = context.collection;
	const db = context.db(modelName);
	if (context.dbSchema) {
		db.withSchema(context.dbSchema);
	}
	if (search) {
		prepSearch(search, context.searchPath, db, modelName, context.storeType);
	}
	// Transient fields never reach the database, in filters as in data.
	getWheres(db, modelName, validOptionsExtractor(context)(query));

	return { db, modelName };
};

export const validOptionsExtractor =
	(context: AppModel) =>
	(opts: Params = {}) => {
		const optsCopy: Params = { ...opts };
		const { transients = [] } = context;
		if (!transients.length) {
			return optsCopy;
		}
		for (const keyWithOperator of Object.keys(optsCopy)) {
			const key = cleanDataKey(keyWithOperator);
			if (transients.includes(key)) {
				delete optsCopy[keyWithOperator];
			}
		}
		return optsCopy;
	};

export const getSQLFinalizer =
	(context: AppModel) =>
	async (options: DbFinalizer, db: any): Promise<FindData> => {
		const { relaxExclude, includeMap, beeSkipCount, query = {}, search } = options;
		const removeExcludes = removeModelExcludes(context);
		const hasKey = getUniqueKeyChecker(context);
		const rowCount = getRowCounter(context);
		const getCollection = collectionInstance(context);
		const unResolved = await db;

		if (hasKey(query)) {
			if (!unResolved.length) {
				return { data: undefined };
			}
			const unResolvedOne = unResolved[0];
			let data = await context.resolveResult(unResolvedOne, includeMap);
			if (!relaxExclude && context.excludes.length) {
				data = removeExcludes(data);
			}
			return { data };
		} else {
			// Count with the same filters as the page, search included: without it the total
			// counted every row matching the query, and pagination ran past the search results.
			const { db: counter } = getCollection({ query, search });
			const counted = await rowCount(applySqlPipeline(context, counter));
			// Postgres returns count(*) as a bigint, which its driver hands over as a string.
			const recordCount = Number(counted?.recordCount ?? 0);
			let data = await context.resolveResult(unResolved, includeMap);
			if (!relaxExclude && context.excludes.length) {
				data = removeExcludes(data) as Params[];
			}
			return beeSkipCount
				? ({ data } as { data: Params[] })
				: ({ data, recordCount } as { data: Params[]; recordCount: number });
		}
	};

export const prepWhere = (context: AppModel, options: FindOptions) => {
	const {
		includes = '*',
		offset = 0,
		limit = DEFAULT_LIMIT,
		orderBy,
		orderDirection,
		search,
		query = {}
	} = options;
	const getCollection = collectionInstance(context);
	const { db, modelName } = getCollection({ query, search });
	const key = context.insertKey || 'id';
	applySqlPipeline(context, db);

	db.offset(offset);

	if (limit) {
		db.limit(limit);
	}

	// Sort columns name their table, so a pipeline join cannot make them ambiguous.
	const qualify = (column: string) => (column.includes('.') ? column : `${modelName}.${column}`);
	const direction = (orderDirection || context.orderDirection || 'ASC').toUpperCase();
	const sortBy = orderBy?.trim() || context.orderBy?.trim() || key;
	db.orderBy(qualify(sortBy), direction);

	return db.select(toSqlProjection(includes, modelName, key));
};
