import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import loader from '../utils/loader.js';
import { appState } from './app-state.js';
import { migrate } from './migrate.js';

const good = 'export default { up: async () => {} };';

describe('migrate.js', () => {
	let base: string;
	const write = async (path: string, content = good) => {
		const file = join(base, path);
		await mkdir(join(file, '..'), { recursive: true });
		await writeFile(file, content);
	};
	const load = () => loader(base).loadMigrations('core');

	beforeEach(async () => {
		base = await mkdtemp(join(tmpdir(), 'appbee-migrate-'));
	});
	afterEach(() => rm(base, { recursive: true, force: true }));

	it('loads migrations by number, named without their extension', async () => {
		for (const name of ['10_c', '9_a', '9_b']) await write(`migrations/core/${name}.ts`);
		await write('migrations/core/notes.md');
		await write('migrations/core/9_a.d.ts', 'export {};');
		expect((await load()).map(({ name }) => name)).toEqual(['9_a', '9_b', '10_c']);
	});

	it('refuses a file without a number', async () => {
		await write('migrations/core/users.ts');
		await expect(load()).rejects.toThrow('must start with a number');
	});

	it('refuses a file that is not a migration', async () => {
		await write('migrations/core/001_users.ts', 'export const up = () => {};');
		await expect(load()).rejects.toThrow('must default-export defineMigration');
	});

	it('needs a migrations folder that matches a connection', async () => {
		await expect(migrate(base)).rejects.toThrow('no migrations folder');
		await write('migrations/reports/001_a.ts');
		await write('config/store.ts', "export default { core: { type: 'sqlite3' } };");
		await expect(migrate(base)).rejects.toThrow('migrations/reports matches no');
	});

	describe('app mode', () => {
		const creates = (table: string) =>
			`export default { up: (db) => db.schema.createTable('${table}', (t) => { t.increments('id'); }) };`;
		const database = (name: string) => ({ type: 'sqlite3' as const, database: join(base, name) });
		const app = async (useMultiTenant: boolean) => {
			await write('config/application.ts', `export default { useMultiTenant: ${useMultiTenant} };`);
			await write(
				'config/store.ts',
				`export default ${JSON.stringify({ core: database('core.db'), acme: database('acme.db') })};`
			);
			await write('migrations/core/1_core.ts', creates('a'));
			await write('migrations/tenant/1_tenant.ts', creates('b'));
		};
		const ran = async (...args: Parameters<typeof migrate>) =>
			(await migrate(...args)).map(({ store, ran }) => [store, ...ran]);

		it('leaves migrations/tenant alone in a standalone app', async () => {
			await app(false);
			expect(await ran(base, { store: 'core' })).toEqual([['core', '1_core']]);
			expect(await ran(base)).toEqual([['core']]);
			await expect(migrate(base, { tenant: '*' })).rejects.toThrow('useMultiTenant');
		});

		it('runs both in a multi-tenant app', async () => {
			await app(true);
			expect(await ran(base)).toEqual([
				['core', '1_core'],
				['acme', '1_tenant']
			]);
		});

		it('refuses a standalone app that only has migrations for tenants', async () => {
			await app(false);
			await rm(join(base, 'migrations/core'), { recursive: true });
			await expect(migrate(base)).rejects.toThrow('useMultiTenant is not true');
			await expect(migrate(base, { connection: database('new.db') })).rejects.toThrow(
				'no migrations/core'
			);
		});

		it.each([
			[false, '1_core'],
			[true, '1_tenant']
		])('migrates a connection with useMultiTenant %s from %s', async (multiTenant, name) => {
			await app(multiTenant);
			const [result] = await migrate(base, { connection: database('new.db') });
			expect(result.ran).toEqual([name]);
		});

		it.each([false, true])('gives migrations isMultitenant %s', async (multiTenant) => {
			await app(multiTenant);
			const seen: unknown[] = [];
			const key = `seen_${multiTenant}`;
			Object.assign(globalThis, { [key]: () => seen.push(appState().env?.isMultitenant) });
			const reports = `export default { up: async () => { globalThis.${key}(); } };`;
			await write('migrations/core/2_mode.ts', reports);
			await write('migrations/tenant/2_mode.ts', reports);
			try {
				await migrate(base, { store: 'core' });
				// Together, as a job that sets up several databases may do.
				await Promise.all(
					['x.db', 'y.db'].map((name) => migrate(base, { connection: database(name) }))
				);
			} finally {
				Reflect.deleteProperty(globalThis, key);
			}
			expect(seen).toEqual([multiTenant, multiTenant, multiTenant]);
			expect(appState().env).toBeUndefined();
		});
	});
});
