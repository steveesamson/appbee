import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './migrate-cli.js';

describe('migrate-cli.js', () => {
	let base: string;
	let out: string[];
	let err: string[];
	const write = async (path: string, content: string) => {
		await mkdir(join(base, path, '..'), { recursive: true });
		await writeFile(join(base, path), content);
	};
	const cli = (...args: string[]) => runCli(['migrate', ...args, '--dir', base]);

	beforeEach(async () => {
		vi.stubEnv('TEST', 'true');
		vi.stubEnv('CLI_TEST_DB', undefined);
		[out, err] = [[], []];
		vi.spyOn(console, 'log').mockImplementation((line) => void out.push(line));
		vi.spyOn(console, 'error').mockImplementation((line) => void err.push(line));
		base = await mkdtemp(join(tmpdir(), 'appbee-cli-'));
		await write(
			'config/store.ts',
			"export default { core: { type: 'sqlite3', database: process.env.CLI_TEST_DB } };"
		);
		await write('.env', `CLI_TEST_DB=${join(base, 'test.db')}`);
		await write(
			'migrations/core/1_users.ts',
			"export default { up: (db) => db.schema.createTable('users', (t) => { t.increments('id'); }), down: (db) => db.schema.dropTable('users') };"
		);
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
		await rm(base, { recursive: true, force: true });
	});

	it('runs, lists and reverts migrations, with settings from an env file', async () => {
		const env = ['--env', join(base, '.env')];
		expect(await cli('status', ...env)).toBe(0);
		expect(await cli(...env)).toBe(0);
		expect(await cli('up')).toBe(0);
		expect(await cli('down', '--store', 'core')).toBe(0);
		expect(out).toEqual([
			'core: pending 1_users',
			'core: ran 1_users; pending none',
			'core: ran nothing; pending none',
			'core: reverted 1_users; pending 1_users'
		]);
		expect(err).toEqual([]);
	});

	it('exits with 1 and says which migration failed, once', async () => {
		vi.stubEnv('CLI_TEST_DB', join(base, 'test.db'));
		await write(
			'migrations/core/2_bad.ts',
			"export default { up: async () => { throw new Error('no good'); } };"
		);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await cli()).toBe(1);
		expect(err).toEqual(['core: 2_bad: no good']);
		expect(warn).not.toHaveBeenCalled();
	});

	it.each([
		[['down'], "'down' needs a store"],
		[['sideways'], "unknown action 'sideways'"],
		[['--stor', 'core'], "Unknown option '--stor'"],
		[['up', 'core'], "unknown command 'migrate up core'"]
	])('refuses %j', async (args, message) => {
		expect(await cli(...args)).toBe(1);
		expect(err.join()).toContain(message);
	});

	it("needs the app's folder", async () => {
		expect(await runCli(['migrate', '--dir', join(base, 'migrations')])).toBe(1);
		expect(err.join()).toContain('--dir dist');
	});

	it('shows help', async () => {
		expect(await runCli([])).toBe(0);
		expect(out.join()).toContain('Usage: appbee migrate');
	});
});
