import { afterEach, describe, expect, it } from 'vitest';
import type { Components, Params, PolicyConfig, Source } from '$lib/types.js';
import { configurePolicies } from '$lib/utils/configure-policies.js';
import { routes } from '$lib/rest/route.js';
import { configureServiceRoutes, configureServices, servicesConfig, useServices } from './index.js';

const ACTIONS = ['start', 'stop', 'disable', 'enable'];
const policy = (mount = '/services'): PolicyConfig => ({
	'*': true,
	get: { [`${mount}/:id?`]: 'isAdmin' },
	post: {
		[mount]: 'isAdmin',
		...Object.fromEntries(ACTIONS.map((action) => [`${mount}/:id/${action}`, 'isAdmin']))
	},
	put: { [`${mount}/:id`]: 'isAdmin' },
	delete: { [`${mount}/:id`]: 'isAdmin' }
});

const app = async (application: Params, { policies = policy() as Params, ...config } = {}) =>
	({
		configuration: {
			application: { appName: 'Test', useMultiTenant: false, ...application },
			store: { core: { type: 'pg' } },
			bus: { url: 'redis://localhost' },
			...config
		},
		models: {},
		modules: { policies: await configurePolicies(policies) }
	}) as unknown as Components;
const useSource = () => ({ db: {}, storeType: 'pg' }) as Source;
const load = (components: Components) => {
	configureServices(components, useSource);
	configureServiceRoutes(components);
};

describe('services', () => {
	afterEach(async () => {
		load(await app({}));
		delete routes.Mine;
	});

	it('loads nothing unless it is on', async () => {
		const components = await app({});
		load(components);
		expect(components.models).toEqual({});
		expect(routes.Services).toBeUndefined();
		expect(() => useServices()).toThrow('set `services` in config/application.ts');
	});

	it('adds the model and the routes when it is on, and drops them when it is off again', async () => {
		const components = await app({ services: true });
		load(components);
		expect(components.models).toHaveProperty('Services');
		expect(Object.keys(routes.Services)).toEqual([
			'mountPoint',
			'get /services/:id?',
			'post /services',
			'put /services/:id',
			'delete /services/:id',
			...ACTIONS.map((action) => `post /services/:id/${action}`)
		]);
		load(await app({}));
		expect(routes.Services).toBeUndefined();
	});

	it('reads its settings, with defaults', async () => {
		const read = async (services: unknown) =>
			servicesConfig((await app({ services })).configuration);
		expect(await read(true)).toEqual({ mountPoint: '/services', concurrency: 10 });
		expect(await read({ concurrency: 2 })).toEqual({ mountPoint: '/services', concurrency: 2 });
		await expect(read({ mountPoint: 'jobs' })).rejects.toThrow('must be a path');
		await expect(read({ concurrency: 0 })).rejects.toThrow('1 or more');
	});

	it('goes where mountPoint says', async () => {
		const services = { mountPoint: '/platform/services' };
		load(await app({ services }, { policies: policy('/platform/services') }));
		expect(routes.Services).toHaveProperty('post /platform/services/:id/start');
	});

	it('does not start while a route has no rule of its own, whatever the global rules say', async () => {
		const components = await app(
			{ services: true },
			{ policies: { ...policy(), post: { '*': true, '/services': 'isAdmin' } } }
		);
		expect(() => load(components)).toThrow(
			`these routes: ${ACTIONS.map((action) => `post /services/:id/${action}`).join(', ')}.`
		);
		expect(routes.Services).toBeUndefined();
	});

	it('does not start without Redis, or on a core it cannot use', async () => {
		const noBus = await app({ services: true }, { bus: undefined } as Params);
		expect(() => load(noBus)).toThrow('config/bus.ts');
		const redisCore = await app({ services: true }, {
			store: { core: { type: 'redis' } }
		} as Params);
		expect(() => load(redisCore)).toThrow('SQL or MongoDB `core`');
	});

	it("does not replace an app's own model or routes", async () => {
		const components = await app({ services: true });
		(components.models as unknown as Params).Services = () => {};
		expect(() => load(components)).toThrow('already has a model named Services');
		routes.Mine = { mountPoint: '/services' };
		const other = await app({ services: true });
		expect(() => load(other)).toThrow('already has routes');
	});

	it('checks input before the database is asked', async () => {
		load(await app({ services: true }));
		const input = { name: 'x', jobName: 'y', cronExpression: '0 0 * * *' };
		const { create, update } = useServices();
		expect(await create({ ...input, cronExpression: 'soon' })).toEqual({
			status: 400,
			error: 'data.cronExpression: Invalid cron expression'
		});
		expect(await create({ ...input, timeZone: 'Nowhere' })).toMatchObject({ status: 400 });
		expect(await create(undefined as never)).toMatchObject({ status: 400 });
		expect(await update(1, { name: ' ' })).toMatchObject({ status: 400 });
		expect(await update('one', { name: 'z' })).toMatchObject({ status: 404 });
	});

	it('must be given the tenant in a multi-tenant app', async () => {
		load(await app({ services: true, useMultiTenant: true }));
		expect(() => useServices()).toThrow('must name the tenant');
		expect(useServices('acme')).toHaveProperty('start');
	});
});
