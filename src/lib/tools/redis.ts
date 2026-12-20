import type { RedisStoreConfig, StoreConfig } from '$lib/types.js';
import type { RedisClientOptions, RedisClientType } from 'redis';
import { errorMessage } from '../utils/handle-error.js';
import { onShutdown } from './shutdown.js';

import { log } from '$lib/tools/logger.js';

/** Store and bus configs both describe a Redis server; the bus calls its URL `url`. */
export type RedisConfig = Pick<
	StoreConfig,
	'host' | 'port' | 'user' | 'password' | 'connectionString' | 'database'
> &
	Pick<RedisStoreConfig, 'url'>;

/**
 * Turns an appbee Redis config into node-redis v4 client options. node-redis takes the host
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

/** Quits a client that is still open; one closed elsewhere is left alone. */
const closeClient = async (client: RedisClientType) => {
	if (client.isOpen) {
		await client.quit();
	}
};

export const useRedis = async (
	config: RedisConfig,
	profile = 'default'
): Promise<RedisClientType> => {
	try {
		const { createClient } = await import('redis');
		const client = watchErrors(createClient(toRedisOptions(config)) as RedisClientType, profile);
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
