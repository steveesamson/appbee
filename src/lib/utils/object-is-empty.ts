import type { BoolType } from '../types.js';

/** True for null, undefined and objects with no own keys (e.g. `bus: {}`). */
const objectIsEmpty = (o: unknown): BoolType => {
	if (!o) {
		return true;
	}
	return typeof o === 'object' && Object.keys(o).length === 0;
};

export default objectIsEmpty;
