import { StatusCodes } from 'http-status-codes';
import type {
	GetContext,
	GetModel,
	HTTP_METHODS,
	NextFunction,
	Params,
	PostContext,
	Request,
	RequestHandler,
	Response,
	RouteConfig,
	Services,
	ServiceResult
} from '$lib/types.js';
import { handleGet, sendModelError } from '$lib/rest/restful.js';
import { routes } from '$lib/rest/route.js';
import type { PolicyMap } from '$lib/utils/configure-policies.js';
import { useSchema, type BeeBase } from '$lib/utils/valibot/schema.js';
import { useServices } from './services.js';

const NAME = 'Services';
/** The routes added by the last configure, to tell them from an app's own. */
let added: RouteConfig | undefined;

/** Changes aren't broadcast: `params` may hold what not every user of the tenant may read. */
const answer =
	(work: (services: Services, req: Request) => Promise<ServiceResult>, ok = StatusCodes.OK) =>
	async (req: Request, res: Response) => {
		const { data, error, status } = await work(useServices(req.context.tenant), req);
		if (error) return sendModelError(res, { error, status });
		res.status(ok).json({ data });
	};
const idOf = (req: Request) => (req.context as { params: Params }).params.id;
const dataOf = (req: Request) => (req.context as PostContext).data;

/** Policies are looked up by route, and these run jobs: a global rule must not open them unseen. */
const assertPolicies = (route: RouteConfig, policies: PolicyMap) => {
	const missing = Object.keys(route)
		.filter((key) => key !== 'mountPoint')
		.filter((key) => !policies[key.split(' ')[0] as HTTP_METHODS]?.[key]?.length);
	if (missing.length) {
		throw new Error(
			`services: config/policy.ts must say who may use each of these routes: ${missing.join(', ')}.`
		);
	}
};

export const removeServiceRoutes = () => {
	if (added && routes[NAME] === added) delete routes[NAME];
	added = undefined;
};

export const addServiceRoutes = (
	mountPoint: `/${string}`,
	getModel: GetModel,
	schema: BeeBase,
	multiTenant: boolean,
	policies: PolicyMap
) => {
	if (routes[NAME] || Object.values(routes).some((route) => route.mountPoint === mountPoint)) {
		throw new Error(
			`services: the app already has routes named ${NAME} or at ${mountPoint}. Set another services.mountPoint, or rename yours.`
		);
	}
	const { sanitizeRead } = useSchema(schema);
	const ownOnly = (req: Request, _res: Response, next: NextFunction) => {
		if (multiTenant) {
			const context = req.context as GetContext;
			context.query = { ...context.query, tenant: context.tenant };
		}
		next();
	};
	const route = {
		mountPoint,
		[`get ${mountPoint}/:id?`]: [sanitizeRead, ownOnly, handleGet(getModel)],
		[`post ${mountPoint}`]: [
			answer(
				(services, req) => services.create(dataOf(req), `${req.currentUser?.id ?? ''}`),
				StatusCodes.CREATED
			)
		],
		[`put ${mountPoint}/:id`]: [answer((services, req) => services.update(idOf(req), dataOf(req)))],
		[`delete ${mountPoint}/:id`]: [answer((services, req) => services.remove(idOf(req)))],
		...Object.fromEntries(
			(['start', 'stop', 'disable', 'enable'] as const).map((action) => [
				`post ${mountPoint}/:id/${action}`,
				[answer((services, req) => services[action](idOf(req)))]
			])
		)
	} as unknown as RouteConfig & Record<string, RequestHandler[]>;
	assertPolicies(route, policies);
	routes[NAME] = added = route;
};
