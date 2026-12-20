/* eslint-disable @typescript-eslint/no-explicit-any */

import clone from 'lodash/clone.js';
import type {
	AppModel,
	FindOptions,
	Params,
	DbFinalizer,
	FindData,
	MongoPipeline
} from '$lib/types.js';
import {
	cleanDataKey,
	DEFAULT_LIMIT,
	getUniqueKeyChecker,
	removeModelExcludes
} from '../common.js';
// import { createConverter } from "$lib/utils/converter.js";
// import { ObjectId } from "mongodb";

export const toProjection = (list: string[] = []) => {
	const cleanList = list.filter((n: string) => n.trim().length > 0);
	if (!cleanList.length) return 1;
	cleanList.push('_id');
	const unique = new Set([...cleanList]);
	return Array.from(unique)
		.map((one: string) => one.trim())
		.filter((one: string) => !!one)
		.reduce((acc: Params, next: string) => {
			acc[next] = true;
			return acc;
		}, {});
};

const operatorsMap: Params<string> = {
	'>': '$gt',
	'>=': '$gte',
	'<': '$lt',
	'<=': '$lte',
	'<>': '$ne',
	'!=': '$ne',
	'~': '$nin'
};

export const getOperator = (ostring: string) => {
	const trimmedString = ostring.trim();
	const field = cleanDataKey(trimmedString);
	const operatorKey = trimmedString.replace(field, '').trim();
	const operator = operatorsMap[operatorKey];
	return { field, operator };
};

export const replaceMongoId = (datas: Params[] | Params) => {
	const eject = (data: Params) => {
		if (data) {
			data.id = data._id;
			delete data._id;
		}
		return data;
	};
	return Array.isArray(datas) ? datas.map((next: Params) => eject(next)) : eject(datas);
};

export const normalizeIncludes = (includes: string = '', context: AppModel): Params<string | 1> => {
	const modelName = context.instanceName.toLowerCase();
	if (includes === '1') return { [modelName]: 1 };
	return includes.length > 0
		? includes.split('|').reduce((acc: Params<1 | string>, next: string) => {
				let strip = `${next.trim()}`;
				strip = strip.indexOf(':') > 0 ? strip : `${modelName}:${strip}`;
				const [model, incls = 1] = strip.split(':').map((r) => r.trim());
				acc[model] = incls;
				if (model === modelName && context.includes?.length) {
					acc[model] = `${incls}, ${context.includes.join(', ')}`;
				}
				return acc;
			}, {})
		: { [modelName]: 1 };
};

export const reduceUnset = (list: string[]) => {
	return list
		.map((s: string) => s.trim())
		.filter((s: string) => !!s)
		.reduce((acc: Params, field: string) => {
			return { ...acc, [field]: '' };
		}, {});
};
export const getMongoParams = (opts: Params) => {
	const whereReducer = (wheres: Params, [key, value]: [string, any]) => {
		const { operator, field } = getOperator(key);

		if (operator === '$nin') {
			// "Not in": a single value is a list of one, as on SQL.
			wheres[field] = { $nin: Array.isArray(value) ? value : [value] };
		} else if (operator) {
			wheres[field] = { [operator]: value };
		} else {
			if (Array.isArray(value)) {
				wheres[field] = { $in: value };
			} else {
				wheres[field] = value;
			}
		}
		return wheres;
	};
	return Object.entries(opts).reduce(whereReducer, {});
};

export const validOptionsExtractor =
	(context: AppModel) =>
	(opts: Params = {}) => {
		const optsCopy: Params = clone(opts);
		const { transients = [] } = context;
		// const convert = createConverter(optsCopy, (x:string) => new ObjectId(x));

		for (const keyWithOperator of Object.keys(optsCopy)) {
			const key = cleanDataKey(keyWithOperator);
			if (transients.length && transients.includes(key)) {
				delete optsCopy[keyWithOperator];
			}
			if (key === 'id') {
				// convert('objectId', keyWithOperator, val);
				const newKey = keyWithOperator.replace('id', '_id');
				optsCopy[newKey] = optsCopy[keyWithOperator];
				delete optsCopy[keyWithOperator];
			}
		}
		return optsCopy;
	};

// export const extractOptions = (opts: Params = {}) => {

// 	const optsCopy: Params = clone(opts);

// 	for (const keyWithOperator of Object.keys(optsCopy)) {
// 		const key = cleanDataKey(keyWithOperator);
// 		if (key === "id") {
// 			const newKey = keyWithOperator.replace("id", "_id");
// 			optsCopy[newKey] = optsCopy[keyWithOperator];
// 			delete optsCopy[keyWithOperator];
// 		}
// 	}
// 	return optsCopy;
// };

export const prepWhere = (context: AppModel, options: FindOptions) => {
	const collection = context.db.collection(context.collection);
	const {
		includes = '',
		offset = 0,
		limit = DEFAULT_LIMIT,
		orderBy,
		orderDirection,
		search,
		query = {}
	} = options;

	const projections =
		typeof includes === 'string' && includes.trim().length
			? toProjection(includes.split(','))
			: Array.isArray(includes) && includes.length
				? toProjection(includes)
				: 1;

	const extractOptions = validOptionsExtractor(context);
	const validOpts = extractOptions({ ...query });
	let queries = getMongoParams(validOpts);

	//Using projection for multi
	const facetArgs = [];

	if (search) {
		// Escape the terms: user text must match literally, not run as a regular expression.
		const cleaned = `${search}`
			.split(' ')
			.filter((a: string) => !!a.trim())
			.map((s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
		const searches: Params[] = context.searchPath.map((fd: string) => ({ [fd]: { $in: cleaned } }));
		if (cleaned.length && searches.length) {
			// $and keeps any existing conditions (including an $or) intact.
			queries = { ...queries, $and: [...(queries.$and ?? []), { $or: searches }] };
		}
	}

	const direction = (orderDirection || context.orderDirection || 'ASC').toUpperCase();

	const dirBit = direction === 'ASC' ? 1 : -1;

	// The default sort is the key, in the requested direction, as on SQL.
	const toField = (name: string) => (name === 'id' ? '_id' : name);
	const sortBy = orderBy?.trim() || context.orderBy?.trim() || context.insertKey || 'id';
	facetArgs.push({ $sort: { [toField(sortBy)]: dirBit } });
	facetArgs.push({ $skip: parseInt(`${offset}`, 10) });
	if (limit) {
		facetArgs.push({ $limit: parseInt(`${limit}`, 10) });
	}
	const cursor = collection.aggregate([
		{ $match: { ...queries } },
		...(context.pipeline as MongoPipeline)(),
		{
			$facet: {
				metadata: [{ $count: 'recordCount' }],
				data: [...facetArgs]
			}
		},
		{
			$project: {
				data: projections,
				// Get total from the first element of the metadata array
				recordCount: { $arrayElemAt: ['$metadata.recordCount', 0] }
			}
		}
	]);

	return { cursor, query };
};

export const getMongoFinalizer =
	(context: AppModel) =>
	async (options: DbFinalizer, cursor: any): Promise<FindData> => {
		const { relaxExclude, includeMap, beeSkipCount, query } = options;
		const removeExcludes = removeModelExcludes(context);
		const _data = await cursor.toArray();
		const { data: unResolved, recordCount = 0 } = _data[0];

		const data = (await context.resolveResult(unResolved, includeMap)) as Params[];

		const hasKey = getUniqueKeyChecker(context);
		if (hasKey(query)) {
			if (!data.length) {
				return { data: undefined };
			}
			let oneData = data[0] as Params;
			if (data && !relaxExclude && context.excludes?.length) {
				oneData = removeExcludes(oneData) as Params;
			}
			return { data: replaceMongoId(oneData) };
		}
		if (data.length && !relaxExclude && context.excludes?.length) {
			return beeSkipCount
				? { data: replaceMongoId(removeExcludes(data)) }
				: { data: replaceMongoId(removeExcludes(data)), recordCount };
		}
		return beeSkipCount
			? { data: replaceMongoId(data) }
			: { data: replaceMongoId(data), recordCount };
	};
