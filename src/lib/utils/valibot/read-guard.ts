import type { AppModel, FindOptions, GetContext, Params } from '$lib/types.js';
import { cleanDataKey } from '$lib/utils/model-types/common.js';

/** Largest page a client may ask for through the default GET handler. */
export const MAX_READ_LIMIT = 1000;
/** Longest search string accepted through the default GET handler. */
export const MAX_SEARCH_LENGTH = 200;

const OPERATORS = new Set(['', '>', '>=', '<', '<=', '<>', '!=', '~']);

type ReadGuardResult =
	{ error: string; options?: undefined } | { error?: undefined; options: FindOptions };

const isPlainObject = (value: unknown): boolean => {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
};

/**
 * A filter value may be a scalar, a class instance a schema produced (ObjectId, Date), or a flat
 * array of those. Plain objects are refused: they are how operator injection such as
 * `?password[$ne]=` reaches MongoDB.
 */
const isSafeValue = (value: unknown): boolean => {
	if (Array.isArray(value)) return value.every((item) => !Array.isArray(item) && isSafeValue(item));
	return !isPlainObject(value);
};

const toNonNegativeInt = (value: unknown): number | undefined | null => {
	if (value === undefined || value === null || value === '') return undefined;
	const n = typeof value === 'number' ? value : Number(value);
	return Number.isInteger(n) && n >= 0 ? n : null;
};

/**
 * Validates a GET context before it reaches the database through the default handler.
 * Only fields declared on the model's schema (or its keys) can be filtered or sorted on, never
 * fields listed in `excludes`; values must be scalars; limit and offset must be non-negative
 * integers, and limit is capped at MAX_READ_LIMIT (0 or none means the cap).
 */
export const guardRead = (model: AppModel, context: GetContext): ReadGuardResult => {
	const {
		query = {},
		params = {},
		includes,
		limit,
		offset,
		orderBy,
		orderDirection,
		search
	} = context;
	const entries = (model.schema as { entries?: Params } | undefined)?.entries;
	const excludes = new Set(model.excludes ?? []);
	const allowed = entries
		? new Set([
				...Object.keys(entries),
				...(model.uniqueKeys ?? []),
				...(model.insertKey ? [model.insertKey] : [])
			])
		: undefined;

	const filters: Params = { ...query, ...params };
	for (const [key, value] of Object.entries(filters)) {
		if (value === undefined) continue;
		const field = cleanDataKey(key);
		const operator = key.trim().replace(field, '').trim();
		if (!OPERATORS.has(operator)) {
			return { error: `Unsupported operator on '${field}'.` };
		}
		if ((allowed && !allowed.has(field)) || excludes.has(field)) {
			return { error: `Filtering on '${field}' is not allowed.` };
		}
		if (!isSafeValue(value)) {
			return { error: `Invalid value for '${field}'.` };
		}
	}

	if (orderBy !== undefined && orderBy !== '') {
		const ob = `${orderBy}`.trim();
		if (typeof orderBy !== 'string' || (allowed && !allowed.has(ob)) || excludes.has(ob)) {
			return { error: `Sorting on '${ob}' is not allowed.` };
		}
	}
	if (
		orderDirection !== undefined &&
		!['asc', 'desc'].includes(`${orderDirection}`.toLowerCase())
	) {
		return { error: "orderDirection must be 'asc' or 'desc'." };
	}

	const lim = toNonNegativeInt(limit);
	const off = toNonNegativeInt(offset);
	if (lim === null || off === null) {
		return { error: 'limit and offset must be non-negative integers.' };
	}
	if (search !== undefined && (typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH)) {
		return { error: `search must be a string of at most ${MAX_SEARCH_LENGTH} characters.` };
	}
	if (includes !== undefined && typeof includes !== 'string' && includes !== 1) {
		return { error: 'includes must be a string.' };
	}

	return {
		options: {
			query: filters,
			includes,
			search: search || undefined,
			orderBy: orderBy || undefined,
			orderDirection,
			offset: off,
			// Models read `limit: 0` as "no limit", so a client's 0 gets the cap like a missing limit.
			limit: lim ? Math.min(lim, MAX_READ_LIMIT) : MAX_READ_LIMIT
		}
	};
};
