import type { RedisClientType } from 'redis';
import type { AppModel, Components, Configuration, GetModel, Source } from '$lib/types.js';
import { addSchema } from '$lib/utils/model-importer.js';
import objectIsEmpty from '$lib/utils/object-is-empty.js';
import { makeModel } from '$lib/utils/store-models.js';
import type { BeeBase } from '$lib/utils/valibot/schema.js';
import { serviceModel } from './service-model.js';
import { addServiceRoutes, removeServiceRoutes } from './service-routes.js';
import { setServices } from './services.js';

const NAME = 'Services';
const SQL = ['pg', 'mysql', 'mysql2', 'oracledb', 'mssql', 'sqlite3'];

/** `services` in config/application.ts with its defaults, or undefined when it is off. */
export const servicesConfig = ({ application }: Configuration) => {
	const services = application?.services;
	if (!services) return undefined;
	const { mountPoint = '/services', concurrency = 10 } = services === true ? {} : services;
	if (!/^\/[^\s]*[^/\s]$/.test(mountPoint)) {
		throw new Error(`services.mountPoint must be a path such as '/services', not '${mountPoint}'.`);
	}
	if (!Number.isInteger(concurrency) || concurrency < 1) {
		throw new Error('services.concurrency must be a whole number, 1 or more.');
	}
	return { mountPoint, concurrency };
};

const modelOf = (models: Models) => (models as unknown as Record<string, GetModel>)[NAME];

/** Adds the Services model, when the app has services on. */
export const configureServices = (
	{ configuration, models }: Components,
	useSource: (source: string) => Source
) => {
	setServices(undefined);
	removeServiceRoutes();
	if (!servicesConfig(configuration)) return;

	const { store, bus, application } = configuration;
	const type = store?.core?.type;
	if (type !== 'mongodb' && !SQL.includes(`${type}`)) {
		throw new Error('services need a SQL or MongoDB `core` in config/store.ts.');
	}
	if (objectIsEmpty(bus)) {
		throw new Error('services need config/bus.ts: their schedule is kept in Redis.');
	}
	if (modelOf(models)) {
		throw new Error(
			`services: the app already has a model named ${NAME}. Rename modules/services.`
		);
	}
	const mongo = type === 'mongodb';
	const multiTenant = application.useMultiTenant === true;
	const model = serviceModel(mongo);
	addSchema(NAME, model.schema as unknown as BeeBase);
	makeModel('services', model, { store, models, useSource, multiTenant });
	setServices({ mongo, multiTenant, model: () => modelOf(models)({}) });
};

/** Adds the routes, on the server. */
export const configureServiceRoutes = ({ configuration, models, modules }: Components) => {
	const config = servicesConfig(configuration);
	if (!config) return;
	const getModel = modelOf(models);
	addServiceRoutes(
		config.mountPoint,
		getModel,
		getModel({}).schema as unknown as BeeBase,
		configuration.application.useMultiTenant === true,
		modules.policies
	);
};

type Connect = {
	client: RedisClientType;
	useSource: (source: string) => Source;
	useTenant: (tenant: string) => Promise<Source | undefined>;
};

/** Connects the services to Redis, if they are on. */
export const connectServices = async ({ configuration }: Components, client: RedisClientType) => {
	if (!servicesConfig(configuration)) return;
	const runner = await import('./service-runner.js');
	runner.connectServices(client, configuration.application.appName);
};

/** Schedules and runs the services, in the worker, if they are on. */
export const startServices = async (
	{ configuration, models, modules }: Components,
	{ client, useSource, useTenant }: Connect
) => {
	const config = servicesConfig(configuration);
	if (!config) return;
	const { runServices } = await import('./service-runner.js');
	const { appName, useMultiTenant } = configuration.application;
	await runServices({
		client,
		appName,
		concurrency: config.concurrency,
		multiTenant: useMultiTenant === true,
		model: (): AppModel => modelOf(models)({}),
		jobs: modules.jobs,
		useSource,
		useTenant
	});
};

export { useServices } from './services.js';
