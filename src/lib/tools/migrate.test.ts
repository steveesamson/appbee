import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import loader from '../utils/loader.js';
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
});
