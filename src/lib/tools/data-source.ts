import type { StoreConfigMap, StoreConfig, DB, Source, DataSource } from '../types.js';
import { errorMessage } from '../utils/handle-error.js';
import { onShutdown } from './shutdown.js';
import { useRedis } from './redis.js';

import { log } from '#lib/tools/logger.js';

const SQLs = ['pg', 'mysql', 'mysql2', 'oracledb', 'mssql', 'sqlite3'];

/**
 * Builds the knex `connection` setting. A connection string is passed as-is (every knex
 * client accepts one); SQLite takes a file name, which comes from `database`.
 */
export const toKnexConnection = ({
	type,
	host,
	user,
	password,
	database,
	connectionString,
	port
}: StoreConfig) => {
	if (connectionString) {
		return connectionString;
	}
	if (type === 'sqlite3') {
		return { filename: database ?? ':memory:' };
	}
	return {
		host,
		user,
		password,
		database,
		...(port ? { port } : {})
	};
};

const createSource = async (config: StoreConfig): Promise<Source> => {
	const {
		type,
		host,
		user,
		password,
		database,
		connectionString,
		port = 0,
		debug = false
	} = config;

	if (type && SQLs.includes(type)) {
		try {
			const { default: knex } = await import('knex');
			// The knex instance itself is the query builder models call as `db(table)`.
			const knx: DB = knex({
				debug,
				client: type,
				connection: toKnexConnection(config),
				...(type === 'sqlite3' ? { useNullAsDefault: true } : {})
			});
			onShutdown(`${type} pool ${database ?? ''}`, () => knx.destroy?.());
			log.info(`Configured ${database ?? ''} db on ${type}`);
			return { db: knx, storeType: type };
		} catch (e) {
			log.error(`Connecting to ${database} SQL type - ${type}`);
			throw new Error(errorMessage(e));
		}
	}

	if (type === 'mongodb') {
		try {
			const { MongoClient } = await import('mongodb');
			let credential = '';
			if (user) {
				const pass = password ? encodeURIComponent(password) : '';
				credential = `${encodeURIComponent(user)}:${pass}@`;
			}
			const url = connectionString ? connectionString : `mongodb://${credential}${host}:${port}`;
			const client = new MongoClient(url);
			await client.connect();
			onShutdown(`mongodb ${database ?? ''}`, () => client.close());
			const db: DB = client.db(database);
			log.info(`Connected successfully to ${database} db on ${type}`);
			return { db, storeType: type };
		} catch (e) {
			log.error(`Connecting to mongodb:${database}`);
			throw new Error(errorMessage(e));
		}
	}

	if (type === 'redis') {
		try {
			// node-redis clients have their own close(), like the other sources.
			const db: DB = await useRedis({ host, port, user, password, connectionString, database });
			return { db, storeType: type };
		} catch (e) {
			log.error(`Connecting to Redis:${database}`);
			throw new Error(errorMessage(e));
		}
	}

	// Fail loudly: an unsupported type used to leave startup waiting forever.
	throw new Error(`Unsupported store type: ${type}`);
};

const configureSources = async (store: StoreConfigMap = {}): Promise<DataSource> => {
	const dataSources = {} as DataSource;
	for (const [key, config] of Object.entries(store)) {
		try {
			dataSources[key] = await createSource(config);
		} catch (e) {
			log.error(e);
			throw new Error(errorMessage(e));
		}
	}
	return dataSources;
};

export { configureSources, createSource };
