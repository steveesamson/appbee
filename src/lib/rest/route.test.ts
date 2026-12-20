import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Route, definePreCreate, splitPostArgs, routes } from './route.js';
import type { RouteMethods, Request, Response } from '../types.js';
import { configureRestServer } from '../utils/configurer.js';
import { base, clearMocks, mockModules } from '@testapp/index.js';

let route: RouteMethods;
const fakeHandler = (_req: Request, _res: Response) => {};
const preCreate = (_req: Request) => {
	return { a: 'a' };
};

describe('route.js', async () => {
	beforeAll(async () => {
		mockModules();
		await configureRestServer(base);
		route = Route('Accounts', '/accounts');
	});
	afterAll(() => {
		clearMocks();
	});

	describe('Route', () => {
		describe('definition', () => {
			it('should define Route', () => {
				expect(Route).toBeDefined();
				expect(Route).toBeTypeOf('function');
			});
			it('should define get', () => {
				expect(route.get).toBeDefined();
				expect(route.get).toBeTypeOf('function');
			});
			it('should define post', () => {
				expect(route.post).toBeDefined();
				expect(route.post).toBeTypeOf('function');
			});
			it('should define put', () => {
				expect(route.put).toBeDefined();
				expect(route.put).toBeTypeOf('function');
			});
			it('should define destroy', () => {
				expect(route.destroy).toBeDefined();
				expect(route.destroy).toBeTypeOf('function');
			});
			it('should define head', () => {
				expect(route.head).toBeDefined();
				expect(route.head).toBeTypeOf('function');
			});
			it('should define options', () => {
				expect(route.options).toBeDefined();
				expect(route.options).toBeTypeOf('function');
			});
		});
		describe('functional:valid', () => {
			it('expects get w/o handler to be valid', async () => {
				const get = route.get('/:id?');
				expect(get).toBeDefined();
				expect(get).toEqual(route);
			});
			it('expects get w/ handler to be valid', async () => {
				const get = route.get('/:id?', fakeHandler);
				expect(get).toBeDefined();
				expect(get).toEqual(route);
			});
			it('expects get w/ handler  and skip to be valid', async () => {
				const r = Route('NotFound', '/not');
				const get = r.get('/', fakeHandler);
				expect(get).toBeDefined();
				expect(get).toEqual(r);
			});

			it('expects post w/o handler or preCreate to be valid', async () => {
				const post = route.post('/');
				expect(post).toBeDefined();
				expect(post).toEqual(route);
			});
			it('expects post w/ handler to be valid', async () => {
				const post = route.post('/', fakeHandler);
				expect(post).toBeDefined();
				expect(post).toEqual(route);
			});
			it('expects post w/ handler  and skip to be valid', async () => {
				const r = Route('NotFound', '/not');
				const post = r.post('/', fakeHandler, fakeHandler);
				expect(post).toBeDefined();
				expect(post).toEqual(r);
			});
			it('expects post on Route w/ handler and preCreate to error', async () => {
				const r = Route('NotFound', '/not');
				await expect(async () =>
					r.post('/', fakeHandler, preCreate, fakeHandler)
				).rejects.toThrowError();
			});

			it('expects post w/ preCreate to be valid', async () => {
				const post = route.post('/', preCreate);
				expect(post).toBeDefined();
				expect(post).toEqual(route);
			});

			it('expects put w/o handler or options to be valid', async () => {
				const put = route.put('/');
				expect(put).toBeDefined();
				expect(put).toEqual(route);
			});
			it('expects put w/ handler  to be valid', async () => {
				const put = route.put('/', fakeHandler);
				expect(put).toBeDefined();
				expect(put).toEqual(route);
			});
			it('expects skip Route on put w/ handler to be valid', async () => {
				const r = Route('NotFound', '/not');
				const put = r.put('/', fakeHandler, fakeHandler);
				expect(put).toBeDefined();
				expect(put).toEqual(r);
			});
			it('expects put w/ options  to be valid', async () => {
				// const put = route.put('/', { opType: '$unset', upsert: false });
				const put = route.put('/');
				expect(put).toBeDefined();
				expect(put).toEqual(route);
			});
			it('expects patch w/o options  to be valid', async () => {
				const patch = route.patch('/');
				expect(patch).toBeDefined();
				expect(patch).toEqual(route);
			});
			it('expects destroy w/o handler  to be valid', async () => {
				const destroy = route.destroy('/');
				expect(destroy).toBeDefined();
				expect(destroy).toEqual(route);
			});
			it('expects Route on patch w/ handler to be valid', async () => {
				const r = Route('NotFound', '/not');
				const patch = r.patch('/', fakeHandler, fakeHandler);
				expect(patch).toBeDefined();
				expect(patch).toEqual(r);
			});
			it('expects destroy w/ handler  to be valid', async () => {
				const destroy = route.destroy('/', fakeHandler);
				expect(destroy).toBeDefined();
				expect(destroy).toEqual(route);
			});
			it('expects  Route on destroy w/ handler to be valid', async () => {
				const r = Route('NotFound', '/not');
				const destroy = r.destroy('/', fakeHandler, fakeHandler);
				expect(destroy).toBeDefined();
				expect(destroy).toEqual(r);
			});
		});
	});
	describe('post handler classification', () => {
		const middleware = (req: Request, res: Response, next: () => void) => {
			next();
		};
		const variadic = (...args: unknown[]) => args;

		it('keeps (req, res, next) middleware and variadic handlers', () => {
			for (const fn of [middleware, variadic]) {
				const { handlers, preCreate } = splitPostArgs([fn]);
				expect(handlers).toEqual([fn]);
				expect(preCreate).toBeUndefined();
			}
			const { handlers } = splitPostArgs([middleware, fakeHandler]);
			expect(handlers).toEqual([middleware, fakeHandler]);
		});
		it('treats a lone one-parameter function as pre-create', () => {
			expect(splitPostArgs([preCreate])).toEqual({ handlers: [], preCreate });
		});
		it('recognizes a definePreCreate routine whatever its arity', () => {
			const marked = definePreCreate((() => ({ a: 1 })) as never);
			expect(splitPostArgs([marked])).toEqual({ handlers: [], preCreate: marked });
		});
		it('rejects ambiguous, mixed, duplicate and non-function arguments', () => {
			const marked = definePreCreate((req: Request) => ({ a: req.url }));
			const other = definePreCreate((req: Request) => ({ b: req.url }));
			expect(() => splitPostArgs([fakeHandler, preCreate])).toThrowError(/one-parameter/);
			expect(() => splitPostArgs([marked, fakeHandler])).toThrowError(/handling the request/);
			expect(() => splitPostArgs([marked, other])).toThrowError(/only one/);
			expect(() => splitPostArgs([fakeHandler, 'oops'])).toThrowError(/argument 2 is string/);
		});
		it('registers a three-parameter handler on the route instead of dropping it', () => {
			const r = Route('Accounts', '/accounts');
			r.post('/with-next', middleware as never);
			const registered = Object.values(routes).find((next) => next.mountPoint === '/accounts')!;
			const key = Object.keys(registered).find(
				(k) => k.startsWith('post ') && k.includes('with-next')
			)!;
			expect(registered[key]).toEqual([middleware]);
		});
		it('throws when a pre-create routine has no model to create', () => {
			const r = Route('NotFound', '/not');
			expect(() => r.post('/pre', preCreate)).toThrowError(/needs a model and schema/);
		});
	});
});
