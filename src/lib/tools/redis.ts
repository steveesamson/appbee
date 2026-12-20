import type { RedisStoreConfig, StoreConfig } from '#lib/types.js';
import type { RedisClientOptions, RedisClientType } from 'redis';
import { errorMessage } from '../utils/handle-error.js';
import { onShutdown } from './shutdown.js';

import { log } from '#lib/tools/logger.js';

/** Store and bus configs both describe a Redis server; the bus calls its URL `url`. */
export type RedisConfig = Pick<
	StoreConfig,
	'host' | 'port' | 'user' | 'password' | 'connectionString' | 'database'
> &
	Pick<RedisStoreConfig, 'url'>;

/**
 * Turns an appbee Redis config into node-redis (5 or 6) client options. node-redis takes the host
 * and port under `socket` and the database as a number; options under other names are ignored
 * silently, which used to send every client to localhost:6379.
 */
export const toRedisOptions = (config: RedisConfig): RedisClientOptions => {
	const { user, password, connectionString, url, host, port, database } = config;
	const options: RedisClientOptions = {};

	const target = connectionString || url;
	if (target) {
		options.url = target;
		return options;
	}
	if (host || port) {
		options.socket = { ...(host ? { host } : {}), ...(port ? { port } : {}) };
	}
	if (user) {
		options.username = user;
	}
	if (password) {
		options.password = password;
	}
	if (database !== undefined && database !== '') {
		const index = Number(database);
		if (Number.isInteger(index) && index >= 0) {
			options.database = index;
		} else {
			log.warn(`Redis: database must be a number, got '${database}'; using the default database.`);
		}
	}
	return options;
};

/**
 * Logs client errors. node-redis emits 'error' on every connection problem, and an
 * EventEmitter with no 'error' listener crashes the process.
 */
const watchErrors = (client: RedisClientType, profile: string) => {
	client.on('error', (e: unknown) => {
		log.error(`Redis error >> ${profile} profile:`, errorMessage(e));
	});
	return client;
};

/** Closes a client that is still open (after its pending commands); one closed elsewhere is left alone. */
const closeClient = async (client: RedisClientType) => {
	if (client.isOpen) {
		await client.close();
	}
};

/** Reconnect attempts before a client has connected once: about 6 seconds in all. */
const STARTUP_RETRIES = 5;

/**
 * node-redis reconnects forever by default, even when the first connection fails (a wrong
 * password, an unknown host), so starting the app used to hang. Until a client has connected
 * once it now retries a few times, for a server that is still starting, then fails with the
 * cause. After that it keeps reconnecting, so a Redis restart doesn't take the app down.
 * Duplicates share the strategy, and connect after the client they copy.
 */
const reconnectStrategy = (state: { connected: boolean }) => (retries: number, cause: Error) => {
	if (state.connected) {
		return Math.min(2 ** retries * 50, 3000);
	}
	if (retries < STARTUP_RETRIES) {
		return 200 * 2 ** retries;
	}
	return new Error(`Could not connect to Redis: ${cause?.message ?? cause}`);
};

export const useRedis = async (
	config: RedisConfig,
	profile = 'default'
): Promise<RedisClientType> => {
	try {
		const { createClient } = await import('redis');
		const options = toRedisOptions(config);
		const state = { connected: false };
		options.socket = { ...options.socket, reconnectStrategy: reconnectStrategy(state) };
		const client = watchErrors(createClient(options) as RedisClientType, profile);
		client.on('ready', () => {
			state.connected = true;
		});
		await client.connect();
		onShutdown(`redis ${profile}`, () => closeClient(client));
		log.info(`Redis connected >> ${profile} profile`);
		return client;
	} catch (e) {
		const error = errorMessage(e);
		log.error('Connecting to Redis - ', error);
		throw new Error(error);
	}
};

/**
 * A connected copy of `client` with the same options. node-redis duplicates start
 * disconnected, and every command on one fails until it connects. Use this for subscribers,
 * which need a connection of their own.
 */
export const connectDuplicate = async (
	client: RedisClientType,
	profile = 'duplicate'
): Promise<RedisClientType> => {
	const copy = watchErrors(client.duplicate() as RedisClientType, profile);
	await copy.connect();
	onShutdown(`redis ${profile}`, () => closeClient(copy));
	return copy;
};

export const closedOverRedis = (redis: RedisClientType) => (): RedisClientType => {
	return redis;
};
