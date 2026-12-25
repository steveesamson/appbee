import { existsSync as x } from 'fs';
import { join } from 'path';
import type { Params, WorkerApp } from '$lib/types.js';
import { workerState } from '../tools/app-state.js';
import {
	configureWorker,
	components,
	connectTenantBus,
	useSource,
	useTenant
} from '../utils/configurer.js';
import { connectServices, startServices } from '../services/index.js';
import objectIsEmpty from '../utils/object-is-empty.js';
import { normalizeSecurity, readTokenSecret } from '../tools/security.js';
import { runShutdown } from '../tools/shutdown.js';

export const work = async (base: string, app: WorkerApp): Promise<void> => {
	const ok = (p: string): boolean => x(join(base, p));

	if (!ok('modules') || !ok('config')) {
		throw Error(
			"Sorry, am bailing; I cannot find 'modules' or 'config' folders in your application."
		);
	}
	await createWorker(base, app);
};

export const createWorker = async (
	base: string,
	app: WorkerApp,
	extension?: Params
): Promise<void> => {
	await configureWorker(base, extension);
	const { configuration, models: model, modules } = components;
	const { application, security, bus } = configuration;
	const securityConfig = normalizeSecurity(security);
	const coreSecurity = securityConfig.core;
	const tokenSecret = readTokenSecret(coreSecurity);
	const { useMultiTenant, uploadDir = '', templateDir = '', appName = '' } = application;
	const { plugins: plugin, jobs: job } = modules;
	if (objectIsEmpty(bus)) {
		throw Error('Sorry, am bailing; I cannot find working config for bus.');
	}

	workerState({
		env: {
			APP_NAME: appName,
			isMultitenant: useMultiTenant === true,
			BASE_DIR: base,
			TEMPLATE_DIR: join(base, templateDir),
			UPLOAD_DIR: join(base, uploadDir),
			SECRET: tokenSecret ?? '',
			security: coreSecurity,
			securityConfig
		},
		model,
		plugin,
		job
	});
	const brel = '../tools/event-bus.js';
	const profile = 'worker';
	const { initQueue } = await import('../tools/bull-queue.js');
	const { initEventBus } = await import(brel);
	const { useRedis, closedOverRedis, connectDuplicate } = await import('../tools/redis.js');
	const redisClient: import('redis').RedisClientType = await useRedis(bus!, profile);
	if (!redisClient) {
		throw new Error('Unable to connect to bus.');
	}
	const subscriber = await connectDuplicate(redisClient, `${profile}-subscriber`);
	const useBus = initEventBus({ redisClient, subscriber, profile });
	connectTenantBus(useBus);
	await connectServices(components, redisClient);
	const { useQueue, useWorker } = initQueue(redisClient);
	workerState({
		useQueue,
		useWorker,
		useBus,
		useRedis: closedOverRedis(redisClient)
	});

	app();
	// After the app's own set-up, which the jobs may rely on.
	await startServices(components, { client: redisClient, useSource, useTenant });
};

/**
 * Stops a worker started with `work`: closes its queues and workers (running jobs finish
 * first), Redis clients and database pools, so the process can exit.
 */
export const closeWorker = (): Promise<void> => runShutdown();
