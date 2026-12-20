import type { Params } from '$lib/types.js';
import { cleanDataKey } from '$lib/utils/model-types/common.js';

/**
 * Only plain objects (`{ $ne: "" }`) are refused: class instances a schema produced, such as
 * ObjectId and Date, are ordinary values. Refusing every object made REST update and delete by
 * id impossible on MongoDB.
 */
const isPlainObject = (value: unknown) => {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
};

/**
 * Checks the filter of a REST update or delete, which reaches the database as is. Returns an
 * error message, or undefined when the filter may be used.
 *
 * - Values must be plain values or lists. An object value (`?email[$ne]=x`) would act as a
 *   MongoDB operator on fields declared loosely (`v.any()`), matching rows the caller never named.
 * - At least one condition must be an equality or list match (`id=3`, `id[]=3&id[]=4`). Range and
 *   negated conditions (`id!=3`, `id~`, `age>1`) may narrow it, but cannot be the whole filter:
 *   on their own they let one request change or delete nearly the entire table.
 *
 * Models called directly from code keep the full filter syntax; this applies to REST requests.
 */
export const guardWriteFilter = (query: Params = {}): string | undefined => {
	let hasEquality = false;
	for (const [key, value] of Object.entries(query)) {
		if (value === undefined) continue;
		if (isPlainObject(value) || (Array.isArray(value) && value.some(isPlainObject))) {
			return `Invalid filter value for '${cleanDataKey(key)}'.`;
		}
		const isEquality = cleanDataKey(key) === key.trim();
		if (isEquality && (!Array.isArray(value) || value.length > 0)) {
			hasEquality = true;
		}
	}
	return hasEquality
		? undefined
		: 'Updates and deletes need at least one equality condition (for example id=3).';
};
