import { errorMessage } from '../utils/handle-error.js';

import { log } from '#lib/tools/logger.js';

type Closer = { name: string; close: () => unknown };

/** Everything that holds a connection or timer open, closed in reverse order of opening. */
const closers: Closer[] = [];

/**
 * Registers something to close when the app shuts down (a Redis client, a queue, a database
 * pool). Returns a function that unregisters it, for resources closed earlier by other means.
 */
export const onShutdown = (name: string, close: () => unknown): (() => void) => {
	const entry = { name, close };
	closers.push(entry);
	return () => {
		const index = closers.indexOf(entry);
		if (index !== -1) closers.splice(index, 1);
	};
};

/**
 * Closes every registered resource, newest first, so dependents close before what they use.
 * A failing closer is logged and the rest still run. Safe to call more than once.
 */
export const runShutdown = async (): Promise<void> => {
	const pending = closers.splice(0).reverse();
	for (const { name, close } of pending) {
		try {
			await close();
		} catch (e) {
			log.error(`shutdown: closing ${name} failed:`, errorMessage(e));
		}
	}
};

/** How many resources are waiting to be closed (for tests and diagnostics). */
export const pendingShutdowns = () => closers.length;
