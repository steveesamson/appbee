/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Server as HTTPServer } from 'http';
import type { Knex } from 'knex';
import type { ScheduledTask } from 'node-cron';
import * as useFetch from './tools/use-fetch.js';
import type { Socket, Server } from 'socket.io';
import type { PolicyMap } from './utils/configure-policies.js';
import type { ModelSchema } from './utils/valibot/schema.js';
import type { Request, Response, Application, NextFunction } from './common/express-extension.js';
import type {
	DBType,
	Params,
	Source,
	MultiPartFile,
	GetContext,
	PostContext,
	PutContext,
	DeleteContext,
	Context
} from './common/base-types.js';

import type { MediaOptions, MediaRoutes } from './tools/use-media.js';

export type RequestHandler = (
	req: Request,
	res: Response,
	next?: NextFunction
) => unknown | Promise<unknown>;
export type {
	Application,
	Params,
	DeleteContext,
	GetContext,
	PostContext,
	PutContext,
	Context,
	Request,
	Source,
	Response,
	NextFunction,
	MultiPartFile,
	Socket,
	Server,
	HTTPServer
};

export type PreCreate = (req: Request) => Params;

export type HTTP_METHODS = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'options';
export type ConfigKeys =
	'application' | 'bus' | 'ldap' | 'policy' | 'security' | 'smtp' | 'store' | 'tenants' | 'view';
export type DBAware = {
	source?: Source;
};
export type RequestAware<T = any> = {
	source?: Source;
	io?: Socket;
	context: T;
};

export type IncludeMap = Params<1 | string>;
export type Result = {
	data?: Params;
	error?: string;
	/** HTTP status for `error`, when the model knows it (e.g. 404, 409). Unset means 500. */
	status?: number;
	recordCount?: number;
};

type PolicyValue = string | true | false | string[];

type GlobalPolicyConfig = {
	'*': PolicyValue;
};

type PolicyKey = '*' | `/${string}`;

type MethodPolicy = {
	[key in PolicyKey]?: PolicyValue;
};
export type PolicyConfig = GlobalPolicyConfig & {
	[key in HTTP_METHODS]?: MethodPolicy;
};

export type MongoUpdateType = '$set' | '$inc' | '$unset' | '$setOnInsert' | '$currentDate';

type UpdateKeys = {
	query: Params;
	data?: Params;
	upsert?: BoolType;
	includes?: string;
};
export type MongoUpdateOptions = UpdateKeys & {
	[key in MongoUpdateType]?: Params;
};

/**
 * SQL updates take values in `data` only: Mongo's update operators answer 400. With `upsert`,
 * a filter that matches nothing inserts a row built from its equality fields plus `data`.
 */
export type SqlUpdateOptions = {
	query: Params;
	data: Params;
	upsert?: BoolType;
	includes?: string;
};

export type UpdateOptions = SqlUpdateOptions | MongoUpdateOptions;
export type UpdateData<T = any> = {
	data?: T;
	error?: string;
	/** HTTP status for `error`, when the model knows it (e.g. 404, 409). Unset means 500. */
	status?: number;
};
export type DeleteData<T = Params> = UpdateData<T>;

export type DeleteOptions<T = any> = {
	query: Partial<T>;
};

export type FindOptions<T = any> = {
	includes?: string | string[] | 1;
	offset?: number;
	limit?: number;
	orderBy?: string;
	orderDirection?: 'ASC' | 'DESC' | 'asc' | 'desc';
	search?: string;
	beeSkipCount?: BoolType;
	relaxExclude?: BoolType;
	query?: Partial<T>;
};

export type CreateOptions<T = any> = {
	data: T;
	includes?: string;
	relaxExclude?: BoolType;
};
export type CreateData<T = any> = {
	data?: T;
	error?: string;
	/** HTTP status for `error`, when the model knows it (e.g. 409). Unset means 500. */
	status?: number;
};

export type FindData<T = any> = {
	data?: T;
	recordCount?: number;
	error?: string;
	/** HTTP status for `error`, when the model knows it. Unset means 500. */
	status?: number;
};

export type DbFinalizer = {
	query: Params;
	/** The search text of the find, so the record count matches the rows it can return. */
	search?: string;
	includeMap: Params<string | 1>;
	relaxExclude?: BoolType;
	beeSkipCount?: BoolType;
};

export type AfterData<T = any> = T[];
export type PubData<T = any> = T | T[];

export type ResolveData<T = any> = T | T[];
/** MongoDB: extra aggregation stages, run after the filter and before paging and counting. */
export type MongoPipeline = () => Params[];
/**
 * SQL: receives the knex query builder of a find (joins, extra `where`s, extra selects). It runs
 * on the records query and on the count query, so it must give the same result each call and
 * leave ordering, limit and offset to `find`.
 */
export type SqlPipeline = (q: Knex.QueryBuilder) => unknown;
export type AppModel = {
	aware: () => DBAware;
	pipeline: MongoPipeline | SqlPipeline;
	resolveResult: (data: ResolveData, includeMap: IncludeMap) => Promise<ResolveData>;
	find: <T = any>(options: FindOptions) => Promise<FindData<T>>;
	create: <T = any>(options: CreateOptions) => Promise<CreateData<T>>;
	update: <T = any>(options: UpdateOptions) => Promise<UpdateData<T>>;
	destroy: <T = any>(options: DeleteOptions) => Promise<DeleteData<T>>;
	postCreate: (req: RequestAware, data: AfterData) => Promise<void>;
	postUpdate: (req: RequestAware, data: AfterData) => Promise<void>;
	postDestroy: (req: RequestAware, data: AfterData) => Promise<void>;
	publishCreate: (req: RequestAware, data: PubData) => void;
	publishUpdate: (req: RequestAware, data: PubData) => void;
	publishDestroy: (req: RequestAware, data: PubData) => void;
	storeType?: string;
	dbSchema: string;
	schema: ModelSchema;
	uniqueKeys: string[];
	includes: string[];
	transients: string[];
	searchPath: string[];
	excludes: string[];
	instanceName: string;
	collection: string;
	db?: any;
	store: string;
	orderBy: string;
	orderDirection: 'ASC' | 'DESC';
	insertKey?: string;
};

export type Model<T extends ModelSchema = ModelSchema> = Partial<AppModel> & {
	schema: T;
};

type IORoute = {
	[key: string]: RequestHandler;
};
export type IORoutes = {
	[key in HTTP_METHODS]: IORoute;
};

//method path is the key, ControllerRequest, the handler is the value
export type RouteConfig = Record<string, RequestHandler[] | string>;

//controller name is the key, its Routes is the value
export type RouteMap = Record<string, RouteConfig>;

export type BoolType = true | false;

export type RedisStoreConfig = {
	host?: string;
	port?: number;
	user?: string;
	password?: string;
	url?: string;
};

export type StoreConfig = {
	type?: DBType;
	host?: string;
	port?: number;
	user?: string;
	database?: string;
	password?: string;
	connectionString?: string;
	flushOnStart?: boolean;
	debug?: BoolType;
};

export type DB = any & { storeType: string };
export type StoreConfigMap = Record<string, StoreConfig>;

/** What `resolve` and `list` in config/tenants.ts are given. */
export type TenantContext = {
	/** The app's models. One that lists tenants has `store: 'core'`: `model.Tenants({})`. */
	model: Models;
};

/** What `resolve` in config/tenants.ts gives for a tenant. */
export type TenantConfig = {
	/** The tenant's connection, the same kind (SQL or MongoDB) as `core`. */
	store: StoreConfig;
	/** The tenant's own settings, read with `utils.useSecurity(tenant)`. */
	security?: Params;
};

/** What `identify` in config/tenants.ts is given about a request or a socket. */
export type TenantRequest = {
	/**
	 * The hostname the client asked for: lower case, no port, '' when it sent none. Behind a proxy it
	 * is X-Forwarded-Host, if `trustProxy` in config/application.ts trusts that proxy.
	 */
	hostname: string;
};

/** config/tenants.ts: finds the tenants that config/store.ts doesn't name, when they are used. */
export type TenantsConfig = {
	/** The tenant's connection and settings, or nothing when there is no such tenant. Throw when the lookup fails. */
	resolve: (
		tenant: string,
		context: TenantContext
	) => Promise<TenantConfig | null | undefined> | TenantConfig | null | undefined;
	/**
	 * Names the tenant a request is for, so that requests without a token reach its database. It never
	 * signs anyone in: `req.currentUser` still comes only from a token, which must be for this tenant.
	 * Give nothing to leave the tenant to the token, or `false` to refuse the request. Throw when the
	 * lookup fails.
	 */
	identify?: (
		request: TenantRequest,
		context: TenantContext
	) => Promise<string | false | null | undefined> | string | false | null | undefined;
	/** Every tenant's name, for `utils.listTenants()`. */
	list?: (context: TenantContext) => Promise<string[]> | string[];
	/** Seconds before a tenant in use is looked up again. Default 60; 0 looks it up on every use. */
	recheckEvery?: number;
	/** Seconds a tenant's connection may be unused before it closes. Default 0: it stays open. */
	idleTimeout?: number;
};

/** A file in `migrations/`. `T` is `Knex` from knex on SQL, `Db` from mongodb on MongoDB. */
export type Migration<T = any> = {
	/** Makes the change. Return or await everything it starts. */
	up: (db: T) => unknown;
	/** Reverts it. Without one, the migration can't be reverted. */
	down?: (db: T) => unknown;
	/** SQL only: `false` runs it outside a transaction, which some statements need. Default true. */
	transaction?: boolean;
};

export type MigrateOptions = {
	/**
	 * `up` (the default) runs what is pending, `down` reverts what the last `up` ran, `status` only
	 * lists, and `unlock` removes the lock a killed process left.
	 */
	action?: 'up' | 'down' | 'status' | 'unlock';
	/** Only this connection in config/store.ts, from the folder with its name. */
	store?: string;
	/** Only this tenant, or `'*'` for every tenant, from `migrations/tenant`. */
	tenant?: string;
	/**
	 * Only this database. In a multi-tenant app it is a tenant's, such as a new one's before it is
	 * registered, and takes `migrations/tenant`; in any other app it takes `migrations/core`.
	 */
	connection?: StoreConfig;
};

/** What `migrate` did on one database. Names are file names without the extension. */
export type MigrationResult = {
	/** The connection's or tenant's name; the database's for a `connection`. */
	store: string;
	/** What ran, or was reverted, this time. */
	ran: string[];
	applied: string[];
	pending: string[];
};

export type MigrationFailure = { store: string; error: string; cause: unknown };

type SocketType = 'polling' | 'websocket';

export type AppConfig = {
	appName: string;
	port: number;
	host: string;
	spa: BoolType;
	ioTransport: SocketType[];
	useMultiTenant: BoolType;
	mountRestOn?: string;
	uploadDir?: string;
	templateDir?: string;
	/** Origins allowed to call the API and sockets from a browser, or "*" for any. Default: none. */
	allowedOrigins?: string[] | '*';
	/** Accept X-HTTP-Method-Override on POST requests. Default false. */
	methodOverride?: boolean;
	/**
	 * Send model change broadcasts to every connected socket, signed in or not. Default false:
	 * single-tenant broadcasts only reach sockets that connected with a valid token.
	 */
	publicBroadcasts?: boolean;
	/** Express "trust proxy" setting: which proxies may set X-Forwarded-* headers. Default false. */
	trustProxy?: boolean | number | string | string[];
	/** Largest JSON, url-encoded or raw request body, in bytes. Default 1 MiB. */
	bodyLimit?: number;
	/** Multipart upload limits. Defaults: 10 MiB per file, 10 files, 100 fields, 1 MiB per field. */
	uploadLimits?: { fileSize?: number; files?: number; fields?: number; fieldSize?: number };
};

export type ViewConfig = {
	engine?: string;
	staticDir?: string;
	viewDir?: string;
	indexFile?: string;
};
export type LdapConfig = {
	host: string;
	port: number;
	user: string;
	password?: string;
};

/** One-way, for the passwords people sign in with. */
export type Hash = {
	verify: (plain: string, hash: string) => Promise<boolean>;
	hash: (plain: string) => Promise<string | undefined>;
};
/** Two-way, for secrets the app must read back. They all reject when they fail. */
export type Encrypt = {
	encrypt: (plain: string) => Promise<string>;
	decrypt: (stored: string) => Promise<string>;
	/**
	 * For changing `encryptionKey`: gives the value encrypted with the current key. One that already
	 * is comes back as it is, so only what changed needs to be stored.
	 */
	reencrypt: (stored: string) => Promise<string>;
};
/** The settings appbee itself reads from config/security.ts. They belong on `core` only. */
export type SecurityCore = (
	| {
			/** Signs and checks every token, for every tenant. At least 32 random characters. */
			tokenSecret: string;
			/** @deprecated Rename it to `tokenSecret`. */
			secret?: string;
	  }
	| {
			/** @deprecated Rename it to `tokenSecret`. */
			secret: string;
			tokenSecret?: string;
	  }
) & {
	/** Seconds, a duration such as '2h', or false for tokens that never expire. Default: '1d'. */
	tokenExpiresIn?: number | string | false;
	/**
	 * Encrypts and decrypts with `utils.useEncrypt`, for every tenant. At least 32 random characters,
	 * not the same as `tokenSecret`. What it encrypted can't be read without it.
	 */
	encryptionKey?: string;
	/**
	 * Keys that `encryptionKey` replaced. `decrypt` tries them after it, and nothing is encrypted
	 * with them. Take one out once `reencrypt` has been over every stored value.
	 */
	previousEncryptionKeys?: string[];
};

/**
 * config/security.ts: `core` holds the token settings and, in a single-tenant app, your own
 * settings; in a multi-tenant app each tenant has its own key, named as in config/store.ts.
 * `T` is the shape of your own settings, which appbee hands back through `utils.useSecurity`.
 */
export type SecretConfig<T extends object = Params> = { core: T & SecurityCore } & Record<
	string,
	T & Partial<SecurityCore>
>;

export type Token = {
	verify: (token: string) => Promise<Params | string | number | undefined>;
	sign: (load: Params) => Promise<string | undefined>;
};

export type CronConfig = {
	key: string;
	name: string;
	schedule: string;
	enabled: BoolType;
	immediate: BoolType;
	timeZone: string;
	task: () => void;
};

export type Resource = {
	name: string;
	value: string;
	id: number;
};

export type SMTPConfig = {
	sender: string;
	host: string;
	port: number;
	secure?: BoolType;
	auth?: {
		user: string;
		pass: string;
	};
	tls?: {
		// do not fail on invalid certs
		rejectUnauthorized: BoolType;
	};
	maxConnections?: number;
	maxMessages?: number;
};

export type GetModel = (req: DBAware) => AppModel;

export type Modules = {
	controllers: RouteMap;
	policies: PolicyMap;
	plugins: Plugins;
	jobs: Jobs;
	middlewares: RequestHandler[];
};

export type AddCronReturn = (() => void) | undefined;

type CronJobStatus = 'stopped' | 'running' | 'disabled';
export type CronJob = {
	key: string;
	name: string;
	runner: ScheduledTask;
	status: CronJobStatus;
};

export type CronMaster = {
	length: number;
	init: (req: DBAware) => void;
	start: (cronKey: string) => BoolType;
	stop: (cronKey: string) => BoolType;
	evict: (cronKey: string) => BoolType;
	add: (cron: CronConfig) => AddCronReturn;
	stopAll: () => BoolType;
	dateToCronExpression: (expressionDate: Date) => string;
	has: (cronKey: string) => BoolType;
};

export type EventHandler = (data: Params) => void;
export type EventBusOptions = {
	/** Connected client the bus publishes with. */
	redisClient: import('redis').RedisClientType;
	/** A second connected client, used only for subscriptions (see `connectDuplicate`). */
	subscriber: import('redis').RedisClientType;
	profile: string;
};
export type EventBusType = {
	name: string;
	on: (eventName: string, fn: EventHandler) => () => void;
	once: (eventName: string, fn: EventHandler) => void;
	emit: (eventName: string, data: Params) => void;
	/** Sends `load` to every socket, or only to the sockets in `room` when one is given. */
	broadcast: (load: Params, room?: string) => void;
};

export type WorkerApp = () => void;

export type BeeQConfig = {
	redis: import('redis').RedisClientType;
	isWorker?: BoolType;
	getEvents?: BoolType;
	sendEvents?: BoolType;
	storeJobs?: BoolType;
	removeOnFailure?: BoolType;
	removeOnSuccess: BoolType;
	autoConnect: BoolType;
};

export type JobEvent = 'completed' | 'failed';
export type JobEventData = {
	completed: { jobId: string; returnvalue?: any };
	failed: { jobId: string; failedReason: string };
};
export type JobEventHandler = (data: JobEventData[JobEvent]) => void;

export type BeeQueueType = {
	addJob: (jobSpec: Params, tag?: string) => Promise<import('bullmq').Job>;
	processJob: (processor: (job: import('bullmq').Job) => Promise<any>) => void;
	on: (event: JobEvent, handler: JobEventHandler) => void;
};
export type DataPagerOptions<T = any> = {
	model: AppModel;
	params?: Params;
	includes?: string | string[] | 1;
	LIMIT?: number;
	debug?: BoolType;
	onPage: (data: T[], next?: () => void) => void;
	/** Called when a page fails to load; paging then ends with onPage([]). Default: log it. */
	onError?: (error: string) => void;
};

export type DataPager = <T>(dataPagerOptions: DataPagerOptions<T>) => {
	start: () => Promise<void>;
};
export type LoaderJob = {
	model: AppModel;
	from: string;
	to: string;
	includes?: string | 1;
	map?: string;
};
type Pipeline = Array<LoaderJob>;

export type DataLoaderOptions<T> = {
	name: string;
	input: ResolveData<T>;
	pipeline: Pipeline;
	debug?: true | false;
};
export type DataLoader = <T>() => (
	dataLoaderOptions: DataLoaderOptions<T>
) => Promise<ResolveData<T>>;

export type RouteMethods = {
	get: (path: string, ...handler: RequestHandler[]) => RouteMethods;
	post: (path: string, ...handlerOrPreCreate: (RequestHandler | PreCreate)[]) => RouteMethods;
	put: (path: string, ...handler: RequestHandler[]) => RouteMethods;
	destroy: (path: string, ...handler: RequestHandler[]) => RouteMethods;
	patch: (path: string, ...handler: RequestHandler[]) => RouteMethods;
	options: (path: string, ...handler: RequestHandler[]) => RouteMethods;
	head: (path: string, ...handler: RequestHandler[]) => RouteMethods;
};

export type IOSocketRequest = Params;

export type IORequest = {
	req: IOSocketRequest;
	cb: (payload: Params) => void;
	method: string;
	socket: Socket;
	ioRoutes: IORoutes;
};

export type DataSource = Record<string, Source>;
export type Configuration = {
	dataSources: DataSource;
	store: StoreConfigMap;
	ldap: LdapConfig;
	security: Params;
	view: ViewConfig;
	application: AppConfig;
	smtp: SMTPConfig;
	policy: PolicyConfig;
	bus: RedisStoreConfig | null;
	/** config/tenants.ts, if the app has one. */
	tenants?: TenantsConfig;
};

export type ModelFactory = {
	store: StoreConfigMap;
	useSource: (source: string) => Source;
	/** In a multi-tenant app a model never falls back to `core`: it must be given its tenant. */
	multiTenant?: boolean;
};

export type Components = {
	configuration: Configuration;
	modules: Modules;
	models: Models;
	dataSources: DataSource;
	ioRoutes: IORoutes;
};

export type Utils = {
	raa: (promise: Promise<Params>) => Promise<Result>;
	useDataLoader: DataLoader;
	useDataPager: DataPager;
	useCronMaster: CronMaster;
	useFetch: () => typeof useFetch;
	useConfig: <T extends keyof Configuration>(config: T) => Configuration[T];
	useSource: (source: string) => Source;
	/** A tenant's connection, opened if needed; undefined when there is no such tenant. */
	useTenant: (tenant: string) => Promise<Source | undefined>;
	/** Looks a tenant up again now, in every process that shares the bus. */
	refreshTenant: (tenant: string) => Promise<void>;
	/** The names `list` in config/tenants.ts gives. */
	listTenants: () => Promise<string[]>;
	useToken: () => Promise<Token>;
	useSecurity: <T extends object = Params>(tenant?: string) => T;
	/** Hashes the passwords people sign in with; a hash can't be turned back. */
	useHash: () => Promise<Hash>;
	/** Encrypts secrets the app must read back, with `encryptionKey` in config/security.ts. */
	useEncrypt: () => Promise<Encrypt>;
	asArray: <T = any>(input: T | T[]) => T[];
};
export type Use = {
	captcha: () => RequestHandler;
	verifyCaptcha: (fields?: { answerField?: string; tokenField?: string }) => RequestHandler;
	excelExport: () => RequestHandler;
	unlink: () => RequestHandler;
	media: (options: MediaOptions) => MediaRoutes;
	schema: (schema: ModelSchema) => RequestHandler;
};

export type ToObjectId = (value: any) => any | any[];

/**
 * A function in jobs/, for an app's `Jobs` entries: `Job` takes any object, `Job<Sms>` takes an
 * `Sms` and `Job<void>` takes nothing. Not BullMQ's Job, which is what a queue hands to a worker.
 */
export type Job<T = Params> = (param: T) => void | Promise<void>;

export type WorkerState = {
	env: {
		APP_NAME: string;
		security: Params;
		BASE_DIR: string;
		UPLOAD_DIR: string;
		TEMPLATE_DIR: string;
		isMultitenant: BoolType;
		SECRET: string;
		/** config/security.ts by key (`core`, then tenants); a flat file is read as `core`. */
		securityConfig?: Record<string, Params>;
	};
	model: Models;
	plugin: Plugins;
	job: Jobs;
	useBus: () => EventBusType;
	useQueue: (queueName: string) => BeeQueueType;
	useWorker: (queueName: string) => BeeQueueType;
	useRedis: () => import('redis').RedisClientType;
};
export type AppState = {
	env: {
		APP_NAME: string;
		security: Params;
		BASE_DIR: string;
		UPLOAD_DIR: string;
		TEMPLATE_DIR: string;
		isMultitenant: BoolType;
		SECRET: string;
		/** config/security.ts by key (`core`, then tenants); a flat file is read as `core`. */
		securityConfig?: Record<string, Params>;
		resources: Resource[];
		IO?: Server;
		APP_PORT: number;
		APP_HOST: string;
		MOUNT_PATH: string;
		PUBLIC_DIR: string;
		VIEW_DIR: string;
		STATIC_DIR: string;
		/** See AppConfig.publicBroadcasts. */
		publicBroadcasts?: boolean;
	};
	model: Models;
	plugin: Plugins;
	useBus: () => EventBusType;
	useQueue?: (queueName: string) => BeeQueueType;
	useWorker?: (queueName: string) => BeeQueueType;
	useRedis?: () => import('redis').RedisClientType;
};
