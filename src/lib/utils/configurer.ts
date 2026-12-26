import { Socket } from 'socket.io';
import type {
	Application,
	Components,
	HTTP_METHODS,
	IORequest,
	IORoutes,
	IOSocketRequest,
	Modules,
	Params,
	Configuration,
	Source,
	DataSource,
	PolicyConfig,
	RequestHandler,
	EventBusType
} from '$lib/types.js';
import { Router } from 'express';
import { routes } from '$lib/rest/route.js';
import realtimeRouter from '$lib/rest/realtime-router.js';
import { configureSources } from '../tools/data-source.js';
import loader, { isDev } from './loader.js';
import registerRealtimePolicies from './register-realtime-policies.js';
import dedupeArray from './dedupe-array.js';
import restRouter from '../rest/rest-router.js';
import { asyncHandler } from '../rest/async-handler.js';
import { configurePolicies } from './configure-policies.js';
import { useGlobals } from './use-globals.js';
import { appState } from '$lib/tools/app-state.js';
import { decodeToken } from '$lib/rest/middlewares/session-user.js';
import { AUTHENTICATED_ROOM, tenantRoom } from './model-types/index.js';

import { clearTenantSecurity } from '$lib/tools/security.js';
import { socketHostname } from '$lib/rest/request-hostname.js';
import { createTenantRegistry, type TenantRegistry } from '$lib/tools/tenants.js';

import { log } from '$lib/tools/logger.js';

const baseTrap: { base: string } = { base: '' };
const ioRoutes: IORoutes = {
	get: {},
	post: {},
	delete: {},
	put: {},
	patch: {},
	head: {},
	options: {}
};

const components: Components = {
	configuration: {} as Configuration,
	modules: {} as Modules,
	models: {} as Models,
	dataSources: {} as DataSource,
	ioRoutes
} as const;

/** Set when the app has config/tenants.ts. */
let tenantRegistry: TenantRegistry | undefined;

const clearComponents = (base: string) => {
	tenantRegistry = undefined;
	clearTenantSecurity();
	baseTrap.base = base;
	components.configuration = {} as Configuration;
	components.modules = {} as Modules;
	components.models = {} as Models;
	components.dataSources = {};
	components.ioRoutes = { ...ioRoutes };
};

/**
 * A connection named in config/store.ts. It never gives a tenant found through config/tenants.ts,
 * even an open one: whether that is open depends on what ran before, so code relying on it would
 * fail now and then. `useTenant` gives both.
 */
const useSource = (source: string): Source => {
	const { dataSources } = components;
	return dataSources[source];
};

/** Whether tenants outside config/store.ts can be found (config/tenants.ts). */
const findsTenants = () => tenantRegistry !== undefined;

/** Whether config/tenants.ts names a request's tenant (`identify`). */
const identifiesTenants = () => tenantRegistry?.identifies === true;

/** The tenant `identify` names for a hostname, false to refuse, undefined to leave it to the token. */
const identifyTenant = async (hostname: string) => tenantRegistry?.identify(hostname);

/** A tenant's connection: the one in config/store.ts, else the one config/tenants.ts finds. */
const useTenant = async (tenant: string): Promise<Source | undefined> => {
	const { dataSources } = components;
	if (Object.hasOwn(dataSources, tenant)) return dataSources[tenant];
	return tenantRegistry?.use(tenant);
};

/** Looks a tenant up again in every process. One in config/store.ts never changes. */
const refreshTenant = async (tenant: string): Promise<void> => {
	if (Object.hasOwn(components.dataSources, tenant)) return;
	await tenantRegistry?.refresh(tenant);
};

const listTenants = async (): Promise<string[]> => {
	if (!tenantRegistry) {
		throw new Error('listTenants: the app has no config/tenants.ts, or is not multi-tenant.');
	}
	return tenantRegistry.list();
};

const configureTenants = ({ tenants, application, store }: Configuration) => {
	if (!tenants) return;
	if (application?.useMultiTenant !== true) {
		log.warn('config/tenants.ts is ignored: useMultiTenant is not true in config/application.ts.');
		return;
	}
	tenantRegistry = createTenantRegistry({
		config: tenants,
		coreType: store?.core?.type,
		context: () => ({ model: components.models })
	});
};

/** Shares `refreshTenant` with the app's other processes over Redis. */
const connectTenantBus = (useBus: () => EventBusType) => tenantRegistry?.connectBus(useBus());

const useConfig = <T extends keyof Configuration>(config: T): Configuration[T] => {
	const { configuration } = components;
	return configuration[config];
};

const configureRestRoutes = async (): Promise<Router> => {
	const { middlewares = [], policies: policiesMap } = components.modules;
	const { loadPolicy } = loader(baseTrap.base);
	const globalPolicy = policiesMap.parent;

	const router = Router();
	for (const route of Object.values(routes)) {
		for (const [key, handler] of Object.entries(route)) {
			if (key === 'mountPoint') {
				continue;
			}
			const [method, rpath] = key.split(/\s+/).map((s: string) => s.trim());
			const nextPolicyParams = policiesMap[method as HTTP_METHODS] || {};
			const nextGlobalPolicy =
				nextPolicyParams.parent && nextPolicyParams.parent.length
					? nextPolicyParams.parent
					: globalPolicy;
			const nextPolicy = nextPolicyParams[key];
			const policyNames: string[] = dedupeArray<string>(
				nextPolicy && nextPolicy.length ? nextPolicy : nextGlobalPolicy
			);
			const policies = [
				restRouter(),
				...middlewares,
				...(await loadPolicy(policyNames)),
				...handler
			];
			// Every handler is wrapped so async failures reach the error handler instead of
			// hanging the request. Socket routes use the raw chain: their runner already
			// handles rejected promises.
			router[method as HTTP_METHODS](rpath, ...(policies as RequestHandler[]).map(asyncHandler));
			const ioRoute = components.ioRoutes[method as HTTP_METHODS];

			if (ioRoute) {
				ioRoute[rpath] = registerRealtimePolicies([
					...policies
				] as RequestHandler[]) as RequestHandler;
			}
		}
	}
	return router;
};

/** setTimeout cannot wait longer than this (about 24.8 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Puts a socket in the rooms that model broadcasts go to, based only on a verified token, never
 * on anything the client claims: the authenticated room, and in a multi-tenant app its tenant's
 * room. The socket leaves those rooms when the token expires, so an expired session stops
 * receiving changes even if the connection stays open. Where `identify` names tenants, a socket on
 * a hostname that is refused or another tenant's joins nothing, as its requests are refused.
 */
export const joinVerifiedRooms = async (socket: Socket, token: string, hostname = '') => {
	const holder: { currentUser?: Params; context?: Params } = {};
	await decodeToken(token, holder as unknown as IOSocketRequest);
	if (!holder.currentUser) {
		return;
	}
	const rooms = [AUTHENTICATED_ROOM];
	const tenant = holder.context?.tenant;
	if (identifiesTenants()) {
		const named = await identifyTenant(hostname);
		if (named !== undefined && named !== tenant) {
			return;
		}
	}
	if (appState().env?.isMultitenant && tenant) {
		rooms.push(tenantRoom(tenant));
	}
	const exp = Number(holder.currentUser.exp);
	const remaining = Number.isFinite(exp) ? exp * 1000 - Date.now() : Infinity;
	if (remaining <= 0) {
		return;
	}
	socket.join(rooms);
	if (remaining !== Infinity) {
		const leave = () => rooms.forEach((room) => socket.leave(room));
		// Tokens that outlive the longest timer get re-checked when that timer fires.
		const timer = setTimeout(
			() => {
				leave();
				if (remaining > MAX_TIMER_MS && socket.connected) {
					joinVerifiedRooms(socket, token, hostname).catch((e: unknown) => log.error(e));
				}
			},
			Math.min(remaining, MAX_TIMER_MS)
		);
		timer.unref?.();
		socket.once('disconnect', () => clearTimeout(timer));
	}
};

const configureRealtimeRoutes = (app: Application) => {
	app.io?.sockets.on('connection', (socket: Socket) => {
		socket.once('disconnect', () => {
			socket.disconnect();
		});
		const authToken = socket.handshake.auth.token;
		const hostname = socketHostname(socket.request, app.get('trust proxy fn'));

		if (authToken) {
			joinVerifiedRooms(socket, authToken, hostname).catch((e: unknown) => log.error(e));
		}

		['get', 'post', 'delete', 'put', 'patch', 'options'].forEach((method: string) => {
			socket.on(method, (req: IOSocketRequest, cb: (re: Params) => void) => {
				// Only the path and body come from the client. Anything else on the socket message
				// (currentUser, context, source, headers...) would let a client forge identity, so
				// it is dropped here. The hostname is the handshake's.
				const request: IORequest = {
					req: {
						path: req?.path,
						body: req?.body,
						hostname,
						headers: authToken
							? {
									authorization: `Bearer ${authToken}`
								}
							: {}
					},
					cb,
					method,
					socket,
					ioRoutes: components.ioRoutes
				};

				realtimeRouter(request);
			});
		});
	});
};

const configureRestServer = async (base: string, extension: Params = {}) => {
	clearComponents(base);
	//Load configs

	const { loadConfig, loadModels, loadMiddlewares, loadControllers, loadPlugins } = loader(base);

	const configuration: Configuration = await loadConfig();

	if ('bus' in extension && isDev) {
		configuration.bus = extension.bus!;
	}
	if ('policies' in extension && isDev) {
		configuration.policy = extension.policies! as PolicyConfig;
	}
	components.configuration = configuration;
	components.dataSources = await configureSources(configuration.store);
	configureTenants(configuration);

	// Load models
	components.models = await loadModels({
		store: configuration.store,
		useSource,
		multiTenant: configuration.application?.useMultiTenant === true
	});
	await useGlobals(isDev, base, components.models);
	//Load middlewares
	components.modules.middlewares = await loadMiddlewares();

	components.modules.policies = await configurePolicies(configuration.policy);

	//Load controllers
	components.modules.controllers = await loadControllers();

	components.modules.plugins = await loadPlugins();
};

const configureWorker = async (base: string, extension: Params = {}) => {
	clearComponents(base);
	const { loadConfig, loadModels, loadPlugins, loadJobs } = loader(base);
	//Load configs
	const configuration: Configuration = await loadConfig();
	if ('bus' in extension && isDev) {
		configuration.bus = extension.bus!;
	}
	components.configuration = configuration;
	components.dataSources = await configureSources(configuration.store);
	configureTenants(configuration);

	// Load models
	components.models = await loadModels({
		store: configuration.store,
		useSource,
		multiTenant: configuration.application?.useMultiTenant === true
	});
	await useGlobals(isDev, base, components.models);
	components.modules.plugins = await loadPlugins();
	components.modules.jobs = await loadJobs();
};

/**
 * What `migrate` needs outside a running app: the config, and the models on `core` that
 * config/tenants.ts finds tenants with. No other connection is opened.
 */
const configureMigrations = async (base: string) => {
	clearComponents(base);
	const { loadConfig, loadModels } = loader(base);
	const configuration: Configuration = await loadConfig();
	components.configuration = configuration;
	const { store, application, tenants } = configuration;
	if (application?.useMultiTenant !== true || !tenants || !store?.core) return;
	components.dataSources = await configureSources({ core: store.core });
	components.models = await loadModels({ store, useSource, multiTenant: true });
};

export {
	configureMigrations,
	configureRealtimeRoutes,
	configureRestRoutes,
	configureRestServer,
	configureWorker,
	useSource,
	useTenant,
	refreshTenant,
	listTenants,
	findsTenants,
	identifiesTenants,
	identifyTenant,
	connectTenantBus,
	useConfig,
	components
};
