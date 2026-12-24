import type {
	RequestHandler,
	PreCreate,
	RouteConfig,
	RouteMap,
	RouteMethods,
	GetModel
} from '../types.js';
import { handleCreate, handleGet, handleUpdate, handleDelete } from './restful.js';
import stringToModelKeyType from '../utils/string-to-model-key-type.js';
import { validateSchema } from '../utils/valibot/schema-validation.js';
import { normalizePath } from '../utils/path-normalizer.js';
import { getSchema } from '../utils/model-importer.js';
import { useSchema } from '../utils/valibot/schema.js';
import { components } from '../utils/configurer.js';

import { log } from '$lib/tools/logger.js';

const routes: RouteMap = {};

const PRE_CREATE = Symbol('appbee.preCreate');
type MarkedPreCreate = PreCreate & { [PRE_CREATE]?: true };

/**
 * Marks a function as a pre-create routine for `Route().post`, so it is never mistaken for a
 * request handler: `post('/', definePreCreate((req) => ({ owner: req.currentUser.id })))`.
 */
export const definePreCreate = (fn: PreCreate): PreCreate => {
	if (typeof fn !== 'function') {
		throw Error('definePreCreate expects a function that returns an object.');
	}
	(fn as MarkedPreCreate)[PRE_CREATE] = true;
	return fn;
};

/**
 * Sorts the functions given to `post` into request handlers and at most one pre-create routine.
 *
 * Classification used to rest on `fn.length` alone: exactly 2 parameters meant handler, 1 meant
 * pre-create, and everything else was dropped without a word. That lost `(req, res, next)`
 * middleware and `(...args)` wrappers. Now:
 * - a function marked with `definePreCreate` is the pre-create routine;
 * - an unmarked function is a pre-create routine only when it is the sole argument and takes
 *   exactly one parameter (the established shorthand `post('/', (req) => ({...}))`);
 * - every other function is a handler.
 * A one-parameter function among several arguments is ambiguous and throws, as does anything
 * that is not a function, more than one pre-create, or a pre-create mixed with handlers.
 * (A handler whose second parameter has a default value reports a length of 1, so on its own it
 * reads as pre-create: name both parameters plainly, or mark pre-create routines explicitly.)
 */
export const splitPostArgs = (
	args: unknown[]
): { handlers: RequestHandler[]; preCreate?: PreCreate } => {
	args.forEach((fn, i) => {
		if (typeof fn !== 'function') {
			throw Error(
				`post expects functions, but argument ${i + 1} is ${fn === null ? 'null' : typeof fn}.`
			);
		}
	});
	const fns = args as ((...a: unknown[]) => unknown)[];
	const isMarked = (fn: unknown) => (fn as MarkedPreCreate)[PRE_CREATE] === true;

	if (fns.length === 1 && !isMarked(fns[0]) && fns[0].length === 1) {
		return { handlers: [], preCreate: fns[0] as unknown as PreCreate };
	}
	const preCreates = fns.filter(isMarked);
	const handlers = fns.filter((fn) => !isMarked(fn));
	if (preCreates.length > 1) {
		throw Error('post accepts only one pre-create routine.');
	}
	if (preCreates.length && handlers.length) {
		throw Error("You cannot pass a pre-create routine since you're handling the request.");
	}
	if (fns.length > 1 && handlers.some((fn) => fn.length === 1)) {
		throw Error(
			'post got a one-parameter function among several. Wrap a pre-create routine in definePreCreate(), ' +
				"or declare a handler's (req, res) parameters."
		);
	}
	return {
		handlers: handlers as unknown as RequestHandler[],
		preCreate: preCreates[0] as PreCreate | undefined
	};
};
type Mount = `/${string}`;
const Route = (module: string, mountPoint: Mount, useModule?: keyof Models): RouteMethods => {
	const { models } = components;
	const candidate = useModule ? useModule : module;
	const getModel = models[stringToModelKeyType(candidate)] as GetModel;
	const schema = getSchema(candidate);

	if (!getModel || !schema) {
		log.warn(`No model was found for module:${candidate}. I hope this is deliberate.`);
	}

	let route: RouteConfig | undefined = Object.values(routes).find(
		(next) => next.mountPoint === mountPoint
	);
	if (!route) {
		route = {};
		route.mountPoint = mountPoint;
		routes[module] = route;
	}

	const { sanitizeRead, sanitizeParams, createSchema, updateSchema, deleteSchema } = schema
		? useSchema(schema)
		: {};

	const maps: RouteMethods = {
		get(path: string, ...handler: RequestHandler[]) {
			path = normalizePath(path, mountPoint);
			const validators: RequestHandler[] = [];
			if (sanitizeRead) {
				// validators.push(validateSchema(readSchema));
				validators.push(sanitizeRead as unknown as RequestHandler);
			}
			if (handler && handler.length) {
				validators.push(...handler);
			}

			if (sanitizeRead) {
				validators.push(handleGet(getModel!));
			}
			route[`get ${path}`] = [...validators];
			return maps;
		},
		post(path: string, ...handlerOrPreCreate: (RequestHandler | PreCreate)[]) {
			path = normalizePath(path, mountPoint);
			const { handlers, preCreate } = splitPostArgs(handlerOrPreCreate);
			const validators: RequestHandler[] = [...handlers];

			if (!handlers.length) {
				if (!createSchema || !getModel) {
					if (preCreate) {
						// A pre-create routine with nothing to create used to be dropped silently.
						throw Error(
							`post ${path}: a pre-create routine needs a model and schema for module '${candidate}'.`
						);
					}
				} else {
					validators.push(validateSchema(createSchema));
					validators.push(handleCreate(getModel, preCreate));
				}
			}
			route[`post ${path}`] = [...validators];

			return maps;
		},
		put(path: string, ...handler: RequestHandler[]) {
			path = normalizePath(path, mountPoint);
			const validators: RequestHandler[] = [];

			if (updateSchema) {
				// Route params (`/:id`) through the field schemas first, as GET does.
				validators.push(sanitizeParams!, validateSchema(updateSchema!));
			}
			if (handler.length) {
				validators.push(...handler);
			}

			if (updateSchema) {
				validators.push(handleUpdate(getModel!));
			}

			route[`put ${path}`] = [...validators];
			return maps;
		},
		destroy(path: string, ...handler: RequestHandler[]) {
			path = normalizePath(path, mountPoint);
			const validators: RequestHandler[] = [];

			if (deleteSchema) {
				validators.push(sanitizeParams!, validateSchema(deleteSchema!));
			}
			if (handler.length) {
				validators.push(...handler);
			}
			if (deleteSchema) {
				validators.push(handleDelete(getModel!));
			}
			route[`delete ${path}`] = [...validators];

			return maps;
		},
		patch(path: string, ...handler: RequestHandler[]) {
			path = normalizePath(path, mountPoint);
			const validators: RequestHandler[] = [];
			if (updateSchema) {
				validators.push(sanitizeParams!, validateSchema(updateSchema!));
			}
			if (handler.length) {
				validators.push(...handler);
			}
			if (updateSchema) {
				validators.push(handleUpdate(getModel!));
			}
			route[`patch ${path}`] = [...validators];
			return maps;
		},
		head(path: string, ...handler: RequestHandler[]) {
			path = normalizePath(path, mountPoint);
			route[`head ${path}`] = handler;
			return maps;
		},
		options(path: string, ...handler: RequestHandler[]) {
			path = normalizePath(path, mountPoint);
			route[`options ${path}`] = handler;
			return maps;
		}
	};
	return maps;
};
export { Route, routes };
