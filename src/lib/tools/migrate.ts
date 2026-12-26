import { join } from 'node:path';
import type {
	AppState,
	Configuration,
	Migration,
	MigrateOptions,
	MigrationFailure,
	MigrationResult,
	StoreConfig
} from '../types.js';
import { components, configureMigrations } from '../utils/configurer.js';
import { fileExists, listDir } from '../utils/files.js';
import { errorMessage } from '../utils/handle-error.js';
import loader from '../utils/loader.js';
import { appState } from './app-state.js';
import { openSource, SQLs } from './data-source.js';
import { runMigrations, type NamedMigration } from './migration-runner.js';
import { normalizeSecurity, readTokenSecret } from './security.js';
import { pendingShutdowns, runShutdown } from './shutdown.js';

import { log } from '$lib/tools/logger.js';

/** The folder every tenant's migrations are in. */
const TENANT = 'tenant';
/** The folder of the shared data, and of everything in an app without tenants. */
const CORE = 'core';
const ACTIONS = ['up', 'down', 'status', 'unlock'];

/** What `migrate` throws when a database failed. The others were still done: see `results`. */
export class MigrationError extends Error {
	constructor(
		readonly failures: MigrationFailure[],
		readonly results: MigrationResult[]
	) {
		super(
			`Migrations failed. ${failures.map(({ store, error }) => `${store}: ${error}`).join('; ')}`
		);
		this.name = 'MigrationError';
	}
}

/** `store` may be looked up only when its turn comes, since a tenant's record is in `core`. */
type Target = { name: string; folder: string; store: () => Promise<StoreConfig> | StoreConfig };

const checkOptions = ({ action = 'up', store, tenant, connection }: MigrateOptions) => {
	if (!ACTIONS.includes(action)) {
		throw new Error(`migrate: unknown action '${action}'. Use one of ${ACTIONS.join(', ')}.`);
	}
	const given = [store, tenant, connection].filter((value) => value !== undefined);
	if (given.length > 1) {
		throw new Error('migrate: give only one of store, tenant and connection.');
	}
	// An unset variable passed as a name must not turn into "every database".
	if (store === '' || tenant === '') throw new Error('migrate: store and tenant must be names.');
	if (!given.length && (action === 'down' || action === 'unlock')) {
		throw new Error(`migrate: '${action}' needs a store, tenant or connection.`);
	}
	return action;
};

const isDatabase = ({ type }: StoreConfig) => type === 'mongodb' || SQLs.includes(`${type}`);

/** The app's mode, read as `serve` and `work` read it. */
const isMultiTenant = ({ application }: Configuration) => application?.useMultiTenant === true;

/** Works out which databases the app has, and which folder each one takes its migrations from. */
const createTargets = (configuration: Configuration, folders: string[]) => {
	const { store = {}, tenants } = configuration;
	const multiTenant = isMultiTenant(configuration);
	const finder = multiTenant ? tenants : undefined;
	const databases = Object.keys(store).filter((name) => isDatabase(store[name]));
	const context = () => ({ model: components.models });

	// A connection with a folder of its own isn't a tenant, whatever else the app keeps in it.
	const isTenant = (name: string) => multiTenant && name !== CORE && !folders.includes(name);
	const known = (name: string, folder = name): Target => ({
		name,
		folder,
		store: () => store[name]
	});
	const found = (name: string): Target => ({
		name,
		folder: TENANT,
		store: async () => {
			const tenant = await finder?.resolve(name, context());
			if (!tenant?.store) {
				throw new Error(
					"there is no such tenant, or it isn't active. Give its connection to migrate it anyway."
				);
			}
			return tenant.store;
		}
	});

	const needFolder = (folder: string) => {
		if (!folders.includes(folder)) throw new Error(`migrate: there is no migrations/${folder}.`);
	};

	return {
		check: () => {
			if (multiTenant && databases.includes(TENANT)) {
				throw new Error(
					`migrate: rename the connection '${TENANT}': migrations/${TENANT} is for every tenant.`
				);
			}
			for (const folder of folders) {
				if (databases.includes(folder)) continue;
				if (folder === TENANT) {
					if (multiTenant) continue;
					const ignored = `migrations/${TENANT} is ignored: useMultiTenant is not true in config/application.ts.`;
					// With nothing else to run, ignoring it would look like success.
					if (folders.length === 1) throw new Error(`migrate: ${ignored}`);
					log.warn(`migrate: ${ignored}`);
				} else {
					throw new Error(
						`migrate: migrations/${folder} matches no SQL or MongoDB connection in config/store.ts.`
					);
				}
			}
		},
		store: (name: string): Target => {
			if (!databases.includes(name)) {
				throw new Error(`migrate: config/store.ts has no SQL or MongoDB connection '${name}'.`);
			}
			if (isTenant(name)) {
				throw new Error(`migrate: '${name}' is a tenant. Use { tenant: '${name}' }.`);
			}
			needFolder(name);
			return known(name);
		},
		/** `core` first: tenants are listed in it. */
		stores: (): Target[] =>
			databases
				.filter((name) => folders.includes(name))
				.sort((a, b) => Number(b === CORE) - Number(a === CORE))
				.map((name) => known(name)),
		tenant: (name: string): Target => {
			if (!multiTenant) {
				throw new Error('migrate: tenant needs useMultiTenant in config/application.ts.');
			}
			needFolder(TENANT);
			if (!Object.hasOwn(store, name)) return found(name);
			if (!databases.includes(name) || !isTenant(name)) {
				throw new Error(`migrate: '${name}' is a connection of the app, not a tenant.`);
			}
			return known(name, TENANT);
		},
		/** Fails before anything runs when the tenants can't be known. */
		checkTenants: () => {
			if (finder && typeof finder.list !== 'function') {
				throw new Error('migrate: config/tenants.ts needs list() to migrate every tenant.');
			}
		},
		tenants: async (): Promise<Target[]> => {
			const listed = (await finder?.list?.(context())) ?? [];
			return [
				...databases.filter(isTenant).map((name) => known(name, TENANT)),
				...[...new Set(listed)].filter((name) => !Object.hasOwn(store, name)).map(found)
			];
		}
	};
};

/** Runs under way that share the environment below, and the one to put back after the last. */
let sharing = 0;
let outerEnv: AppState['env'];

/**
 * What code run by `migrate` reads from the environment: the app's mode, and the secrets `resolve`
 * may decrypt a tenant's settings with. A running app has its own.
 */
const withEnv = async <T>(configuration: Configuration, work: () => Promise<T>) => {
	const securityConfig = normalizeSecurity(configuration.security);
	const security = securityConfig.core;
	const SECRET = readTokenSecret(security) ?? '';
	if (sharing++ === 0) outerEnv = appState().env;
	appState({
		env: {
			...outerEnv,
			SECRET,
			security,
			securityConfig,
			isMultitenant: isMultiTenant(configuration)
		}
	});
	try {
		return await work();
	} finally {
		if (--sharing === 0) appState({ env: outerEnv });
	}
};

/**
 * Brings the app's databases up to date with its `migrations/` folder, or reverts, lists or
 * unlocks them. Without a store, tenant or connection it takes every database: the connections in
 * config/store.ts, `core` first, then every tenant. A tenant that fails doesn't stop the others;
 * the MigrationError thrown at the end has both. The app's mode (`useMultiTenant`) decides whether
 * there are tenants, and which folder a `connection` takes: `tenant` with them, `core` without.
 *
 * It opens and closes its own connections, so it also works inside a running server or worker.
 */
export const migrate = async (
	base: string,
	options: MigrateOptions = {}
): Promise<MigrationResult[]> => {
	const action = checkOptions(options);
	const root = join(base, 'migrations');
	if (!fileExists(root)) throw new Error(`migrate: there is no migrations folder in ${base}.`);
	const folders = listDir(root).filter((name) => !name.startsWith('.'));

	const { loadConfig, loadMigrations } = loader(base);
	const loaded = new Map<string, NamedMigration[]>();
	const results: MigrationResult[] = [];
	const failures: MigrationFailure[] = [];

	const fail = (store: string, e: unknown) => {
		failures.push({ store, error: errorMessage(e) ?? 'Unknown error', cause: e });
		log.error(`migrate: ${store} failed:`, errorMessage(e));
	};
	const run = async ({ name, folder, store }: Target) => {
		try {
			const { source, close } = await openSource(await store());
			try {
				const state = await runMigrations(source, loaded.get(folder)!, action);
				results.push({ store: name, ...state });
				log.info(
					`migrate: ${name}: ${action}, ${state.ran.length} ran, ${state.pending.length} pending`
				);
			} finally {
				await close();
			}
		} catch (e) {
			fail(name, e);
		}
	};
	/** Reads every file it will need first, so a broken one stops the run before it starts. */
	const load = async (names: string[]) => {
		for (const name of names) loaded.set(name, await loadMigrations(name));
	};
	const finish = () => {
		if (failures.length) throw new MigrationError(failures, results);
		return results;
	};

	// Something to shut down means a server or worker runs here: use what it has loaded.
	const running = pendingShutdowns() > 0;
	const { store, tenant, connection } = options;
	if (connection) {
		if (!isDatabase(connection)) {
			throw new Error(`migrate: connection must be SQL or MongoDB, not ${connection.type}.`);
		}
		// Only the config is needed: no connection of the app is opened, not even core.
		const loadedConfig = running && components.configuration.application;
		const configuration = loadedConfig ? components.configuration : await loadConfig();
		const folder = isMultiTenant(configuration) ? TENANT : CORE;
		if (!folders.includes(folder)) throw new Error(`migrate: there is no migrations/${folder}.`);
		const migrateIt = async () => {
			await load([folder]);
			await run({ name: connection.database ?? folder, folder, store: () => connection });
			return finish();
		};
		return loadedConfig ? migrateIt() : withEnv(configuration, migrateIt);
	}

	const work = async () => {
		const targets = createTargets(components.configuration, folders);
		const everyTenant = async () => {
			let tenants: Target[] = [];
			try {
				tenants = await targets.tenants();
			} catch (e) {
				fail('listing the tenants', e);
			}
			for (const target of tenants) await run(target);
		};

		targets.check();
		if (store !== undefined) {
			const target = targets.store(store);
			await load([target.folder]);
			await run(target);
		} else if (tenant !== undefined && tenant !== '*') {
			const target = targets.tenant(tenant);
			await load([TENANT]);
			await run(target);
		} else {
			const withTenants = isMultiTenant(components.configuration) && folders.includes(TENANT);
			if (tenant === '*' && !withTenants) {
				throw new Error(
					`migrate: tenants need useMultiTenant in config/application.ts and migrations/${TENANT}.`
				);
			}
			if (withTenants) targets.checkTenants();
			const stores = tenant === '*' ? [] : targets.stores();
			await load([...stores.map(({ folder }) => folder), ...(withTenants ? [TENANT] : [])]);
			for (const target of stores) {
				await run(target);
				// What comes next may need this one, the tenants above all.
				if (failures.length && action === 'up') return finish();
			}
			if (withTenants) await everyTenant();
		}
		return finish();
	};

	if (running) return work();
	try {
		await configureMigrations(base);
		return await withEnv(components.configuration, work);
	} finally {
		await runShutdown();
	}
};

/** Types a file in `migrations/`: `export default defineMigration({ up, down })`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a knex instance or a MongoDB Db
export const defineMigration = <T = any>(migration: Migration<T>) => migration;
