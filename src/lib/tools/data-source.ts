import type { StoreConfigMap, StoreConfig, DB, Source, DataSource } from '../types.js';
import { errorMessage } from '../utils/handle-error.js';
import { onShutdown } from './shutdown.js';
import { useRedis } from './redis.js';

import { log } from '$lib/tools/logger.js';

export const SQLs = ['pg', 'mysql', 'mysql2', 'oracledb', 'mssql', 'sqlite3'];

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

/** An open SQL or MongoDB connection, with what is needed to close it safely while the app runs. */
export type OpenSource = {
	source: Source;
	close: () => Promise<unknown>;
	/** Whether something is using a connection now: a query, a transaction or an open cursor batch. */
	busy: () => boolean;
	/** When it was last used, in milliseconds; 0 before the first use. */
	lastUsed: () => number;
};

type MongoConnection = Omit<OpenSource, 'source'> & { client: import('mongodb').MongoClient };

const openMongoClient = async (url: string): Promise<MongoConnection> => {
	const { MongoClient } = await import('mongodb');
	const client = new MongoClient(url);
	let inUse = 0;
	let usedAt = 0;
	client.on?.('connectionCheckedOut', () => {
		inUse++;
		usedAt = Date.now();
	});
	client.on?.('connectionCheckedIn', () => {
		inUse--;
		usedAt = Date.now();
	});
	try {
		await client.connect();
	} catch (e) {
		// A client that failed to connect keeps monitoring the server until it is closed.
		await client.close?.().catch(() => {});
		throw e;
	}
	return {
		client,
		close: () => client.close(),
		busy: () => inUse > 0,
		lastUsed: () => usedAt
	};
};

/**
 * Gives every source with the same URL (server, login and options) one MongoDB client, since a
 * client serves any number of databases. The client closes when its last source does. `busy` and
 * `lastUsed` are the whole client's, so no source on it looks unused while another is at work.
 */
export const shareMongoClients = () => {
	const shared = new Map<string, { opening: Promise<MongoConnection>; sources: number }>();
	return async (url: string): Promise<MongoConnection> => {
		const entry = shared.get(url) ?? { opening: openMongoClient(url), sources: 0 };
		shared.set(url, entry);
		entry.sources++;
		let connection: MongoConnection;
		try {
			connection = await entry.opening;
		} catch (e) {
			// The next source tries again with a new client.
			if (shared.get(url) === entry) shared.delete(url);
			throw e;
		}
		let released = false;
		return {
			...connection,
			close: async () => {
				if (released) return;
				released = true;
				if (--entry.sources > 0) return;
				shared.delete(url);
				await connection.close();
			}
		};
	};
};

/** Opens a SQL or MongoDB connection. The caller closes it. */
export const openSource = async (
	config: StoreConfig,
	connectMongo: (url: string) => Promise<MongoConnection> = openMongoClient
): Promise<OpenSource> => {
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
			log.info(`Configured ${database ?? ''} db on ${type}`);
			let usedAt = 0;
			knx.on?.('query', () => {
				usedAt = Date.now();
			});
			return {
				source: { db: knx, storeType: type },
				close: async () => knx.destroy?.(),
				busy: () => {
					const pool = knx.client?.pool;
					return !!pool && pool.numUsed() + pool.numPendingAcquires() > 0;
				},
				lastUsed: () => usedAt
			};
		} catch (e) {
			log.error(`Connecting to ${database} SQL type - ${type}`);
			throw new Error(errorMessage(e));
		}
	}

	if (type === 'mongodb') {
		try {
			let credential = '';
			if (user) {
				const pass = password ? encodeURIComponent(password) : '';
				credential = `${encodeURIComponent(user)}:${pass}@`;
			}
			const url = connectionString ? connectionString : `mongodb://${credential}${host}:${port}`;
			const { client, ...connection } = await connectMongo(url);
			const db: DB = client.db(database);
			log.info(`Connected successfully to ${database} db on ${type}`);
			return { source: { db, storeType: type }, ...connection };
		} catch (e) {
			log.error(`Connecting to mongodb:${database}`);
			throw new Error(errorMessage(e));
		}
	}

	// Fail loudly: an unsupported type used to leave startup waiting forever.
	throw new Error(`Unsupported store type: ${type}`);
};

const createSource = async (config: StoreConfig): Promise<Source> => {
	const { type, host, user, password, database, connectionString, port = 0 } = config;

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

	const { source, close } = await openSource(config);
	onShutdown(`${type} ${database ?? ''}`, close);
	return source;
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
