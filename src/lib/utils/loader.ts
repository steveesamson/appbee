import { resolve, basename } from 'path';
import { ofExtension, listDir, fileExists } from './files.js';
import type {
	RouteMap,
	Configuration,
	ConfigKeys,
	ModelFactory,
	RequestHandler
} from '../types.js';
import { denyAll, allowAll } from '$lib/rest/policies/index.js';
import { routes } from '$lib/rest/route.js';
import importModel from './model-importer.js';
import type { NamedMigration } from '$lib/tools/migration-runner.js';
import { log } from '$lib/tools/logger.js';

export const isDev = process.env.NODE_ENV === 'development' || process.env.TEST === 'true';
let ext = '.js';
if (isDev) {
	ext = '.ts';
}

const fetchTypeFiles = ofExtension(ext);

const loader = (base: string) => {
	log.debug(`loader: ${base} (isDev=${isDev}, loading ${ext} files)`);

	const loadConfig = async (): Promise<Configuration> => {
		const configPath = resolve(base, 'config'),
			configs: Configuration = {} as Configuration,
			list = fetchTypeFiles(configPath);

		for (let i = 0; i < list.length; ++i) {
			const config = list[i],
				name = basename(config, ext),
				configObject = await import(resolve(configPath, config));

			configs[name as ConfigKeys] = configObject.default;
		}

		return configs;
	};

	const loadMiddlewares = async (): Promise<RequestHandler[]> => {
		const mwbase = resolve(base, 'middlewares');
		if (!fileExists(mwbase)) return [];

		const modules = [],
			list = fetchTypeFiles(mwbase);

		for (let i = 0; i < list.length; ++i) {
			const module = list[i],
				moduleObject = await import(resolve(mwbase, module));

			modules.push(moduleObject.default);
		}

		return modules;
	};

	const loadPolicy = async (policies: string[]): Promise<RequestHandler[]> => {
		const policiesMap: RequestHandler[] = [];
		if (policies.includes('allowAll')) {
			policiesMap.push(allowAll as RequestHandler);
		}
		if (policies.includes('denyAll')) {
			policiesMap.push(denyAll);
		}

		const filteredPolicies = policies.filter((p: string) => !['allowAll', 'denyAll'].includes(p));
		for (const l of filteredPolicies) {
			const policyPath = resolve(base, 'policies', l) + ext;
			if (fileExists(policyPath)) {
				const policy = await import(policyPath);
				policiesMap.push(policy.default);
			} else {
				throw new Error('Policy definition for: ' + l + ' is undefined');
			}
		}
		return policiesMap;
	};
	const loadJobs = async (): Promise<Jobs> => {
		const jbase = resolve(base, 'jobs');
		const jobs = {} as Jobs;
		if (fileExists(jbase)) {
			const list = fetchTypeFiles(jbase);
			for (let i = 0; i < list.length; ++i) {
				const job = await import(resolve(jbase, list[i]));
				Object.assign(jobs, job);
			}
		}
		return jobs;
	};
	const loadPlugins = async (): Promise<Plugins> => {
		const pgbase = resolve(base, 'plugins');
		const plugins = {} as Plugins;
		if (fileExists(pgbase)) {
			const list = fetchTypeFiles(pgbase);
			for (let i = 0; i < list.length; ++i) {
				const plugin = await import(resolve(pgbase, list[i]));
				Object.assign(plugins, plugin);
			}
		}
		return plugins;
	};

	const loadControllers = async (): Promise<RouteMap> => {
		const mdbase = resolve(base, 'modules');
		const list = listDir(mdbase),
			len = list.length;

		for (let i = 0; i < len; ++i) {
			await import(resolve(mdbase, list[i], `controller${ext}`));
		}
		return routes;
	};

	const loadModels = ({ store, useSource, multiTenant }: ModelFactory): Promise<Models> => {
		const mdbase = resolve(base, 'modules');
		const list = listDir(mdbase);
		const models: Models = {} as Models;

		return new Promise((resolveOk, reject) => {
			const createNextModel = async (modelName: string) => {
				const modelFile = resolve(mdbase, modelName, `model${ext}`);
				await importModel(modelName, modelFile, models, { store, useSource, multiTenant }, reject);

				if (list.length) {
					await createNextModel(list.shift()!);
				} else {
					resolveOk(models);
				}
			};
			if (!list.length) {
				resolveOk(models);
			} else {
				createNextModel(list.shift()!);
			}
		});
	};

	/** The migrations in one folder of `migrations/`, oldest first. */
	const loadMigrations = async (folder: string): Promise<NamedMigration[]> => {
		const dir = resolve(base, 'migrations', folder);
		const files = fetchTypeFiles(dir).filter((file) => !file.endsWith('.d.ts'));
		const migrations = await Promise.all(
			files.map(async (file) => {
				const name = basename(file, ext);
				const where = `migrations/${folder}/${file}`;
				if (!/^\d+_/.test(name)) {
					throw new Error(
						`${where}: the name must start with a number, like 20260131090000_${name}.`
					);
				}
				const { default: migration } = await import(resolve(dir, file));
				if (typeof migration?.up !== 'function') {
					throw new Error(`${where} must default-export defineMigration({ up, down }).`);
				}
				return { ...migration, name };
			})
		);
		return migrations.sort(
			(a, b) => parseInt(a.name, 10) - parseInt(b.name, 10) || (a.name < b.name ? -1 : 1)
		);
	};

	return {
		loadConfig,
		loadMigrations,
		loadPolicy,
		loadMiddlewares,
		loadControllers,
		loadPlugins,
		loadModels,
		loadJobs
	};
};

export default loader;
