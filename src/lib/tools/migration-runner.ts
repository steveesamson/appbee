import type { DB, Migration, Source } from '../types.js';
import { errorMessage } from '../utils/handle-error.js';
import { SQLs } from './data-source.js';

import { log } from '$lib/tools/logger.js';

/** A migration and the name it is recorded under: its file's name, without the extension. */
export type NamedMigration = Migration & { name: string };

export type MigrationAction = 'up' | 'down' | 'status' | 'unlock';

/** Names in the order they ran, or would run. */
export type MigrationState = { ran: string[]; applied: string[]; pending: string[] };

/** Where a database keeps its history: a table on SQL, a collection on MongoDB. */
export const HISTORY = 'appbee_migrations';
export const LOCK = `${HISTORY}_lock`;

type Runner = {
	/** The names recorded as applied. */
	applied: () => Promise<string[]>;
	/** The names the last `up` applied. */
	lastBatch: () => Promise<string[]>;
	/** Both give the names that ran. */
	up: () => Promise<string[]>;
	down: () => Promise<string[]>;
	unlock: () => Promise<unknown>;
};

const locked = () =>
	new Error(
		"another process is migrating this database. If none is (one was killed), run migrate with action 'unlock'."
	);

const cannotRevert = (names: string[]) =>
	new Error(`${names.join(', ')} can't be reverted: there is no down().`);

/**
 * Runs one step, with the migration's name in its error. A step that gives no promise is refused:
 * a knex builder that isn't returned or awaited never runs, yet would be recorded as applied.
 */
const step = async (name: string, direction: 'up' | 'down', work: Migration['up'], db: DB) => {
	try {
		const running = work(db) as PromiseLike<unknown> | undefined;
		if (typeof running?.then !== 'function') {
			throw new Error(`${direction}() must return its work, or be async and await it.`);
		}
		await running;
	} catch (e) {
		throw new Error(`${name}: ${errorMessage(e)}`, { cause: e });
	}
};

/** knex does the work on SQL. Names come without an extension, so .ts and .js runs agree. */
const sqlRunner = (db: DB, migrations: NamedMigration[]): Runner => {
	// knex prints each failure as well as throwing it, and names a command appbee doesn't have.
	if (db.client?.logger) db.client.logger.warn = log.debug;
	const config = {
		tableName: HISTORY,
		migrationSource: {
			getMigrations: async () => migrations,
			getMigrationName: ({ name }: NamedMigration) => name,
			getMigration: async ({ name, up, down, transaction }: NamedMigration) => ({
				up: (trx: DB) => step(name, 'up', up, trx),
				// knex wants both. Reverting one without is refused before it gets here.
				down: (trx: DB) =>
					down ? step(name, 'down', down, trx) : Promise.reject(cannotRevert([name])),
				...(transaction === undefined ? {} : { config: { transaction } })
			})
		}
	};
	const run = async (work: Promise<[number, string[]]>) => {
		try {
			return (await work)[1];
		} catch (e) {
			throw (e as Error)?.name === 'MigrationLocked' ? locked() : e;
		}
	};
	return {
		applied: async () => {
			const [completed] = await db.migrate.list({
				...config,
				disableMigrationsListValidation: true
			});
			return completed.map(({ name }: { name: string }) => name);
		},
		lastBatch: () =>
			db(HISTORY).where('batch', db(HISTORY).max('batch')).orderBy('id', 'desc').pluck('name'),
		up: () => run(db.migrate.latest(config)),
		down: () => run(db.migrate.rollback(config)),
		unlock: () => db.migrate.forceFreeMigrationsLock(config)
	};
};

type HistoryRecord = { _id: string; batch: number; at: Date };

const mongoRunner = (db: DB, migrations: NamedMigration[]): Runner => {
	const history = db.collection(HISTORY);
	const lock = db.collection(LOCK);
	const records = (): Promise<HistoryRecord[]> =>
		history.find().sort({ batch: 1, at: 1 }).toArray();
	const lastBatchOf = (all: HistoryRecord[]) => {
		const batch = Math.max(0, ...all.map((record) => record.batch));
		return { batch, names: all.filter((record) => record.batch === batch).map(({ _id }) => _id) };
	};
	const withLock = async (work: () => Promise<string[]>) => {
		try {
			await lock.insertOne({ _id: 'lock', at: new Date() });
		} catch (e) {
			throw (e as { code?: number })?.code === 11000 ? locked() : e;
		}
		try {
			return await work();
		} finally {
			await lock.deleteOne({ _id: 'lock' });
		}
	};
	/** Each one is recorded as soon as it is done, so a failure leaves the earlier ones recorded. */
	const each = async (
		direction: 'up' | 'down',
		todo: NamedMigration[],
		record: (name: string) => Promise<unknown>
	) => {
		const ran: string[] = [];
		for (const migration of todo) {
			const work = migration[direction];
			if (work) await step(migration.name, direction, work, db);
			await record(migration.name);
			ran.push(migration.name);
		}
		return ran;
	};
	return {
		applied: async () => (await records()).map(({ _id }) => _id),
		lastBatch: async () => lastBatchOf(await records()).names,
		// History is read again under the lock: another process may just have finished.
		up: () =>
			withLock(async () => {
				const all = await records();
				const batch = lastBatchOf(all).batch + 1;
				const done = new Set(all.map(({ _id }) => _id));
				return each(
					'up',
					migrations.filter(({ name }) => !done.has(name)),
					(name) => history.insertOne({ _id: name, batch, at: new Date() })
				);
			}),
		down: () =>
			withLock(async () => {
				const names = new Set(lastBatchOf(await records()).names);
				return each('down', migrations.filter(({ name }) => names.has(name)).reverse(), (name) =>
					history.deleteOne({ _id: name })
				);
			}),
		unlock: () => lock.deleteOne({ _id: 'lock' })
	};
};

/** Runs `action` on one database. `migrations` are all it should have, oldest first. */
export const runMigrations = async (
	{ db, storeType }: Source,
	migrations: NamedMigration[],
	action: MigrationAction
): Promise<MigrationState> => {
	const runner = (SQLs.includes(storeType) ? sqlRunner : mongoRunner)(db, migrations);
	if (action === 'unlock') await runner.unlock();

	const known = new Map(migrations.map((migration) => [migration.name, migration]));
	const before = await runner.applied();
	const missing = before.filter((name) => !known.has(name));
	if (missing.length && action !== 'unlock') {
		throw new Error(
			`${missing.join(', ')} ran on this database, but the file is gone. Put it back: applied migrations are never renamed or deleted.`
		);
	}

	let ran: string[] = [];
	if (action === 'up') {
		ran = await runner.up();
	} else if (action === 'down' && before.length) {
		const stuck = (await runner.lastBatch()).filter((name) => !known.get(name)?.down);
		if (stuck.length) throw cannotRevert(stuck);
		ran = await runner.down();
	}

	const applied = ran.length ? await runner.applied() : before;
	return {
		ran,
		applied,
		pending: [...known.keys()].filter((name) => !applied.includes(name))
	};
};
