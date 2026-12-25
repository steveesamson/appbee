import { join } from 'node:path';
import express, { Router } from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import { Server } from 'socket.io';
import { createServer as createHTTPServer } from 'node:http';
import methodOverride from 'method-override';
import {
	components,
	configureRealtimeRoutes,
	configureRestRoutes,
	configureRestServer
} from '../utils/configurer.js';
import { appState } from '../tools/app-state.js';
import beeMultiparts from './multiparts.js';
import type { Params, Resource, Application } from '../types.js';
import objectIsEmpty from '../utils/object-is-empty.js';
import { jsonErrorHandler } from './error-handler.js';
import { resolvePublicDir } from './static-dir.js';
import { runShutdown } from '../tools/shutdown.js';
import { checkSecretStrength, normalizeSecurity } from '../tools/security.js';

import { log } from '$lib/tools/logger.js';

export const createRestServer = async (
	base: string,
	extension: Params = {}
): Promise<Application> => {
	await configureRestServer(base, extension);

	const { configuration, modules, models: model } = components;

	const { view, application, security, bus /*, smtp*/ } = configuration;
	const securityConfig = normalizeSecurity(security);
	const coreSecurity = securityConfig.core;
	checkSecretStrength(coreSecurity.secret);
	const { staticDir = '', viewDir = '' } = view ?? {};
	// Fails fast on a staticDir that would expose the app folder; undefined means no static files.
	const publicDir = resolvePublicDir(base, staticDir);
	const {
		useMultiTenant,
		port,
		host,
		mountRestOn,
		ioTransport: transports,
		uploadDir = '',
		templateDir = '',
		appName = ''
	} = application;
	const { controllers, plugins: plugin } = modules;

	const resources: Resource[] = Object.keys(controllers)
		.sort()
		.map((key: string, index: number) => ({
			name: key,
			value: key.toLowerCase(),
			id: index + 1
		}));

	resources.push({ name: 'Core', value: 'core', id: resources.length + 1 });

	// if (!objectIsEmpty(smtp)) {
	// 	const { useMailer } = await import('../tools/mailer.js');
	// 	appState({ sendMail: useMailer(smtp) });
	// }

	appState({
		env: {
			APP_NAME: appName,
			APP_PORT: port,
			APP_HOST: host,
			MOUNT_PATH: mountRestOn || '',
			BASE_DIR: base,
			PUBLIC_DIR: publicDir ?? '',
			UPLOAD_DIR: join(base, staticDir, uploadDir),
			VIEW_DIR: join(base, viewDir),
			STATIC_DIR: staticDir,
			TEMPLATE_DIR: join(base, templateDir),
			SECRET: coreSecurity.secret,
			security: coreSecurity,
			securityConfig,
			isMultitenant: useMultiTenant === true,
			publicBroadcasts: application.publicBroadcasts === true,
			resources
		}
	});

	let redisClient: import('redis').RedisClientType | undefined;
	const brel = `../tools/event-bus.js`;
	if (!objectIsEmpty(bus)) {
		const profile = 'server';
		const { initQueue } = await import('../tools/bull-queue.js');
		const { initEventBus } = await import(brel);
		const { useRedis, closedOverRedis, connectDuplicate } = await import('../tools/redis.js');
		redisClient = await useRedis(bus!, profile);
		if (!redisClient) {
			throw new Error('Unable to connect to bus.');
		}
		const subscriber = await connectDuplicate(redisClient, `${profile}-subscriber`);
		const useBus = initEventBus({ redisClient, subscriber, profile });
		const { useQueue, useWorker } = initQueue(redisClient);
		appState({
			useQueue,
			useWorker,
			useBus,
			useRedis: closedOverRedis(redisClient)
		});
	} else {
		const { initEventBus } = await import(brel);
		const useBus = initEventBus();
		appState({
			useBus
		});
	}

	appState({ model, plugin });
	const app: Application = express();
	// Trusting X-Forwarded-* from anyone lets clients spoof req.ip and req.protocol. Only trust
	// what the app is configured to sit behind (Express's own default is to trust nothing).
	app.set('trust proxy', application.trustProxy ?? false);

	const {
		env: { PUBLIC_DIR, APP_PORT, MOUNT_PATH = '' }
	} = appState();
	// Cross-origin access is off unless the app lists the origins it serves ("*" for any). The
	// default used to be any origin.
	const corsOptions = application.allowedOrigins
		? {
				origin: application.allowedOrigins
			}
		: undefined;
	const middleware: express.RequestHandler[] = [
		helmet(),
		...(corsOptions ? [cors(corsOptions)] : []),
		// Compression goes before the static files so they are compressed too.
		compression(),
		// Only a configured public folder is served; there is no fallback to the app folder.
		...(PUBLIC_DIR ? [express.static(PUBLIC_DIR)] : []),
		// Letting a header turn a POST into a PUT or DELETE gets around proxies and firewalls
		// that filter on the method, so it is opt-in.
		...(application.methodOverride === true ? [methodOverride()] : []),
		// appbee's Request adds `context` to Express's, which Express's handler type cannot know.
		beeMultiparts({
			...(application.bodyLimit ? { bodyLimit: application.bodyLimit } : {}),
			...(application.uploadLimits ?? {})
		}) as unknown as express.RequestHandler
	];
	app.use(middleware);

	// An undefined transports would replace Socket.IO's default list and crash its constructor.
	const ioServerOptions = {
		cors: corsOptions,
		...(transports?.length ? { transports } : {})
	};
	const httpServer = createHTTPServer(app);
	const io = new Server(httpServer, ioServerOptions);

	if (redisClient) {
		const { createAdapter } = await import('@socket.io/redis-adapter');
		const { connectDuplicate } = await import('../tools/redis.js');
		// The adapter needs its own connected subscriber; a bare duplicate() is not connected.
		io.adapter(createAdapter(redisClient, await connectDuplicate(redisClient, 'socket-adapter')));
	}
	app.server = httpServer;
	app.io = io;
	const { env: oenv } = appState();
	appState({ env: { ...oenv, IO: io } });

	const router: Router = await configureRestRoutes();
	configureRealtimeRoutes(app);
	app.use(MOUNT_PATH, router);

	// Unknown paths answer in JSON like every other error, not with Express's HTML page.
	app.use((_req: express.Request, res: express.Response) => {
		res.status(404).json({ error: 'Not Found' });
	});

	// The error handler goes last so it sees errors from the routes, including rejected async
	// handlers. Messages and stacks of server errors are only shown when NODE_ENV is
	// "development"; TEST=true (which switches the loader to .ts files) no longer turns them on.
	app.use(jsonErrorHandler(process.env.NODE_ENV === 'development'));

	const listenPort = typeof extension.port === 'number' ? extension.port : APP_PORT;
	await new Promise<void>((resolve, reject) => {
		const onError = (error: Error) => {
			httpServer.off('listening', onListening);
			reject(error);
		};
		const onListening = () => {
			httpServer.off('error', onError);
			resolve();
		};
		httpServer.once('error', onError);
		httpServer.once('listening', onListening);
		// Bind to the configured host only; without one, listen on all interfaces as before.
		if (host) {
			httpServer.listen(listenPort, host);
		} else {
			httpServer.listen(listenPort);
		}
	});

	const address = httpServer.address();
	const boundPort = typeof address === 'object' && address ? address.port : listenPort;
	if (boundPort !== APP_PORT) {
		const { env } = appState();
		appState({ env: { ...env, APP_PORT: boundPort } });
	}
	log.info(`Server running at http://${host || '0.0.0.0'}:${boundPort}`);
	return app;
};

/**
 * Stops the server: new connections are refused, sockets are disconnected, then every Redis
 * client, queue, worker and database pool the app opened is closed, so the process can exit.
 * It used to close only the HTTP server and leave the rest running.
 */
export const closeRestServer = async (app?: Application): Promise<void> => {
	const server = app?.server;
	if (app?.io) {
		// Closes the Socket.IO server and, through it, the HTTP server.
		await new Promise<void>((resolve) => app.io!.close(() => resolve()));
	}
	if (server?.listening) {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	await runShutdown();
};
