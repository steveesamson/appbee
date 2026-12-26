import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { MigrateOptions, MigrationResult } from '../types.js';
import { errorMessage } from '../utils/handle-error.js';

export const HELP = `Usage: appbee migrate [action] [options]

Actions
  up       run what is pending (the default)
  down     revert what the last up ran; needs --store or --tenant
  status   list what is pending
  unlock   remove the lock a killed run left; needs --store or --tenant

Options
  --store <name>    only this connection in config/store.ts
  --tenant <name>   only this tenant, or '*' for every tenant
  --dir <folder>    the app's folder, which holds config/ (default: the current one)
  --env <file>      read environment variables from this file first
  --help            show this
`;

const print = (results: MigrationResult[], action?: string) => {
	const verb = action === 'down' ? 'reverted' : 'ran';
	for (const { store, ran, pending } of results) {
		const done = ['status', 'unlock'].includes(action ?? '')
			? ''
			: `${verb} ${ran.join(', ') || 'nothing'}; `;
		console.log(`${store}: ${done}pending ${pending.join(', ') || 'none'}`);
	}
};

const parse = (args: string[]) =>
	parseArgs({
		args,
		allowPositionals: true,
		options: {
			store: { type: 'string' },
			tenant: { type: 'string' },
			dir: { type: 'string' },
			env: { type: 'string' },
			help: { type: 'boolean', short: 'h' }
		}
	});

/** The app's folder. Outside production, one that holds only .ts files is loaded as they are. */
const findApp = (dir = '.') => {
	const base = resolve(dir);
	const has = (ext: string) => existsSync(join(base, 'config', `store${ext}`));
	if (!has('.ts') && !has('.js')) {
		throw new Error(
			`there is no config/store in ${base}. Give your app's folder with --dir, like --dir dist.`
		);
	}
	if (process.env.NODE_ENV === undefined && !has('.js')) process.env.NODE_ENV = 'development';
	const wanted =
		process.env.NODE_ENV === 'development' || process.env.TEST === 'true' ? '.ts' : '.js';
	if (!has(wanted)) {
		throw new Error(
			`NODE_ENV is '${process.env.NODE_ENV ?? ''}', which needs config/store${wanted}, and ${base} has none.`
		);
	}
	return base;
};

const explain = (error: unknown) => {
	const message = errorMessage(error);
	const code = (error as { code?: string })?.code;
	return code === 'ERR_UNKNOWN_FILE_EXTENSION' || code === 'ERR_MODULE_NOT_FOUND'
		? `${message}\nIf your app runs with a TypeScript loader such as tsx, use it here too: NODE_OPTIONS='--import tsx' npx appbee migrate`
		: message;
};

/** The `appbee` command. Gives its exit code: 0, or 1 when anything failed. */
export const runCli = async (args: string[]): Promise<number> => {
	try {
		const { positionals, values } = parse(args);
		const [command, action, ...rest] = positionals;
		if (values.help || !command) {
			console.log(HELP);
			return 0;
		}
		if (command !== 'migrate' || rest.length) {
			throw new Error(`unknown command '${positionals.join(' ')}'. See appbee --help.`);
		}
		if (values.env !== undefined) process.loadEnvFile(values.env);
		const base = findApp(values.dir);

		// Loaded only now: what is set above decides whether appbee reads .ts or .js files.
		const [{ migrate, MigrationError }, { setLogLevel }] = await Promise.all([
			import('./migrate.js'),
			import('./logger.js')
		]);
		// The command prints the outcome itself. APPBEE_LOG_LEVEL brings the log lines back.
		if (!process.env.APPBEE_LOG_LEVEL) setLogLevel('silent');

		const { store, tenant } = values;
		try {
			const options = { action: action as MigrateOptions['action'], store, tenant };
			print(await migrate(base, options), action);
			return 0;
		} catch (error) {
			if (!(error instanceof MigrationError)) throw error;
			print(error.results, action);
			for (const failure of error.failures) console.error(`${failure.store}: ${failure.error}`);
			return 1;
		}
	} catch (error) {
		console.error(`appbee: ${explain(error)}`);
		return 1;
	}
};
