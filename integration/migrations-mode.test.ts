import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import knex from 'knex';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StoreConfig } from '$lib/types.js';
import { storeNames } from './stores.js';

// `migrate` in both modes of an app, on every store. The app is written to a temporary folder.
const servers = {
	pg: { type: 'pg', host: '127.0.0.1', port: 55432, user: 'appbee', password: 'appbee' },
	mysql: { type: 'mysql2', host: '127.0.0.1', port: 53306, user: 'appbee', password: 'appbee' }
} as const;
const mongoUrl = 'mongodb://127.0.0.1:57017';
const names = ['core', 'acme', 'extra'].map((name) => `it_mode_${name}`);
const [core, acme, extra] = names;

const removeDatabases = async (store: string, recreate = false) => {
	if (store === 'mongodb') {
		const client = await MongoClient.connect(mongoUrl);
		for (const name of names) await client.db(name).dropDatabase();
		await client.close();
	} else if (store === 'pg' || store === 'mysql') {
		const { type, ...server } = servers[store];
		// Only root may create databases on the MySQL server. Its first login needs the server's key,
		// which is safe to ask for here: the server is a local container.
		const root = store === 'mysql' ? { user: 'root', allowPublicKeyRetrieval: true } : {};
		const admin = knex({ client: type, connection: { ...server, ...root, database: 'appbee' } });
		for (const name of names) {
			await admin.raw('drop database if exists ??', [name]);
			if (!recreate) continue;
			await admin.raw('create database ??', [name]);
			if (store === 'mysql') await admin.raw("grant all on ??.* to 'appbee'@'%'", [name]);
		}
		await admin.destroy();
	}
};

describe.each(storeNames)('migrate in both app modes on %s', (storeName) => {
	describe.each([false, true])('useMultiTenant %s', (multiTenant) => {
		let base: string;
		let lib: typeof import('$lib/tools/migrate.js') & typeof import('$lib/tools/data-source.js');
		const modes: unknown[] = [];
		const key = `mode_${storeName}_${multiTenant}`;

		const connection = (database: string): StoreConfig => {
			if (storeName === 'mongodb') {
				return { type: 'mongodb', connectionString: mongoUrl, database };
			}
			if (storeName === 'sqlite') return { type: 'sqlite3', database: join(base, database) };
			return { ...servers[storeName as keyof typeof servers], database };
		};
		const write = async (path: string, content: string) => {
			await mkdir(join(base, path, '..'), { recursive: true });
			await writeFile(join(base, path), content);
		};
		/** The tables, or collections, that the app's migrations made in a database. */
		const made = async (database: string) => {
			const { source, close } = await lib.openSource(connection(database));
			try {
				const found: string[] = [];
				for (const name of ['shared', 'notes']) {
					const exists =
						storeName === 'mongodb'
							? (await source.db.listCollections({ name }).toArray()).length > 0
							: await source.db.schema.hasTable(name);
					if (exists) found.push(name);
				}
				return found;
			} finally {
				await close();
			}
		};

		beforeAll(async () => {
			// An app's config is read only once, so each app gets fresh modules.
			vi.resetModules();
			const [migrate, dataSource, state, logger] = await Promise.all([
				import('$lib/tools/migrate.js'),
				import('$lib/tools/data-source.js'),
				import('$lib/tools/app-state.js'),
				import('$lib/tools/logger.js')
			]);
			logger.setLogLevel('silent');
			lib = { ...migrate, ...dataSource };
			Object.assign(globalThis, {
				[key]: () => modes.push(state.appState().env?.isMultitenant)
			});

			base = await mkdtemp(join(tmpdir(), 'appbee-mode-'));
			await removeDatabases(storeName, true);
			const creates = (table: string) => `export default {
				up: (db) => {
					globalThis.${key}();
					return db.schema
						? db.schema.createTable('${table}', (t) => { t.increments('id'); })
						: db.createCollection('${table}');
				},
				down: (db) => db.schema ? db.schema.dropTable('${table}') : db.collection('${table}').drop()
			};`;
			const store = { core: connection(core), acme: connection(acme) };
			await write('config/application.ts', `export default { useMultiTenant: ${multiTenant} };`);
			await write('config/store.ts', `export default ${JSON.stringify(store)};`);
			await write('migrations/core/1_shared.ts', creates('shared'));
			await write('migrations/tenant/1_notes.ts', creates('notes'));
		});
		afterAll(async () => {
			Reflect.deleteProperty(globalThis, key);
			await removeDatabases(storeName);
			await rm(base, { recursive: true, force: true });
		});

		it('migrates the databases its mode has, and gives migrations the mode', async () => {
			const results = await lib.migrate(base);
			expect(results.map(({ store, ran }) => [store, ran])).toEqual([
				['core', ['1_shared']],
				...(multiTenant ? [['acme', ['1_notes']]] : [])
			]);
			expect(await made(core)).toEqual(['shared']);
			expect(await made(acme)).toEqual(multiTenant ? ['notes'] : []);
			expect(modes).toEqual(multiTenant ? [true, true] : [false]);
		});

		it('migrates and reverts a connection from the folder of its mode', async () => {
			const [name, table] = multiTenant ? ['1_notes', 'notes'] : ['1_shared', 'shared'];
			const [up] = await lib.migrate(base, { connection: connection(extra) });
			expect(up.ran).toEqual([name]);
			expect(await made(extra)).toEqual([table]);
			const [down] = await lib.migrate(base, { action: 'down', connection: connection(extra) });
			expect(down.ran).toEqual([name]);
			expect(await made(extra)).toEqual([]);
		});

		it('reverts core by name', async () => {
			const [down] = await lib.migrate(base, { action: 'down', store: 'core' });
			expect(down.ran).toEqual(['1_shared']);
			expect(await made(core)).toEqual([]);
		});
	});
});
