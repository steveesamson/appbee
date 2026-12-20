/* eslint-disable @typescript-eslint/no-explicit-any */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

/** Anything with these four methods can take appbee's logs: console, pino, winston... */
export type Logger = {
	debug: (...args: any[]) => void;
	info: (...args: any[]) => void;
	warn: (...args: any[]) => void;
	error: (...args: any[]) => void;
};

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

let target: Logger = console;
let level: LogLevel | undefined;

/** The level set with setLogLevel, else APPBEE_LOG_LEVEL, else "info". */
const currentLevel = (): LogLevel => {
	if (level) return level;
	const fromEnv = `${process.env.APPBEE_LOG_LEVEL ?? ''}`.toLowerCase() as LogLevel;
	return fromEnv in RANK ? fromEnv : 'info';
};

const emit =
	(at: Exclude<LogLevel, 'silent'>) =>
	(...args: any[]) => {
		if (RANK[at] >= RANK[currentLevel()]) {
			target[at](...args);
		}
	};

/**
 * appbee's logger. Messages below the current level are dropped; the rest go to the logger set
 * with setLogger (console by default).
 */
export const log: Logger = {
	debug: emit('debug'),
	info: emit('info'),
	warn: emit('warn'),
	error: emit('error')
};

/** Sends appbee's logs to another logger, e.g. `setLogger(pino())`. */
export const setLogger = (logger: Logger) => {
	target = logger;
};

/** Sets the lowest level logged; "silent" turns logging off. Overrides APPBEE_LOG_LEVEL. */
export const setLogLevel = (next: LogLevel | undefined) => {
	level = next;
};
