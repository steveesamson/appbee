/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Server as HTTPServer } from "http";
import type { ScheduledTask } from "node-cron";
import * as useFetch from "./tools/use-fetch.ts";
import type { Socket, Server } from "socket.io";
import type { PolicyMap } from "./utils/configure-policies.ts";
import type { Base } from './utils/valibot/schema.ts';
import type { Application as ExpressApplication, NextFunction as ExpressNextFunction, Request as ExpressRequest, Response as ExpressResponse } from "express";

export type Params<K = any> = Record<string, K>;
// export 
type FileRenameTo = {
    renameTo: (dir: string, fileName: string) => Promise<{
        data?: {
            src: string;
            text: string;
        }, error?: string;
    }>
}
export type MultiPartFile = FileRenameTo & {
    fieldname: string;
    filename: string;
    encoding: string;
    path: string;
    ext: string;
    mimetype: string;
}
// export 
type DBType =
    | "pg"
    | "mysql"
    | "mysql2"
    | "oracledb"
    | "mssql"
    | "sqlite3"
    | "mongodb"
    | "redis"
    | "kafka"
    | "rabbitmq";

export type Source = {
    db: any,
    storeType: DBType
}

//local
type BaseContext = {
    tenant?: string;
    __client_time?: string;
    params: Params;
    //  includes?: string | string[] | 1;
    includes?: string;
}

export type GetContext<T = any> = BaseContext & {
    query: Partial<T>;
    offset?: number;
    limit?: number;
    orderBy?: string;
    search?: string;
    orderDirection?: "ASC" | "DESC" | "asc" | "desc";
}
export type PostContext<T = any> = BaseContext & {
    data: T;
};
export type PutContext<T = any> = BaseContext & {
    data: Partial<T>;
    query: Partial<T>;
};
export type DeleteContext<T = any> = BaseContext & {
    query: Partial<T>;
};

export type Context = (GetContext | PostContext | PutContext | DeleteContext);


/**
 * Augmented express Request. Inlines the properties consumers actually use
 * so that no "express" import appears in the emitted .d.ts file.
 *
 * The `context` field is added here directly — no namespace merging needed,
 * no dependency on the augmentation being in scope.
 */
export interface Request extends ExpressRequest {
    // ── Core express Request properties ──
    params: Record<string, string>;
    query: Record<string, string | string[] | undefined>;
    body: any;
    headers: Record<string, string | undefined>;
    method: string;
    path: string;
    url: string;
    originalUrl: string;
    baseUrl: string;
    hostname: string;
    ip: string;
    ips: string[];
    protocol: string;
    secure: boolean;
    xhr: boolean;
    cookies: Record<string, string>;
    signedCookies: Record<string, string>;
    get(name: string): string | undefined;
    get(name: "set-cookie"): string[] | undefined;
    header(name: "set-cookie"): string[] | undefined;
    header(name: string): string | undefined;
    accepts(): string[];
    accepts(type: string): string | false;
    accepts(type: string[]): string | false;
    accepts(...type: string[]): string | false;
    is(type: string): string | false;
    // ── Augmented field ──
    context: Context;
    files?: MultiPartFile[];
    source?: Source;
    io?: Socket;
    _query: { sid: string };
    currentUser?: Params;
    aware: () => ({ io?: Socket; source?: Source; context: Context });
}

export interface Response extends ExpressResponse {
    status(code: number): this;
    json(body: unknown): this;
    send(body?: unknown): this;
    sendStatus(code: number): this;
    set(field: string, value: string | string[]): this;
    set(fields: Record<string, string | string[]>): this;
    get(field: string): string | undefined;
    type(type: string): this;
    redirect(url: string): void;
    redirect(status: number, url: string): void;
    end(data?: unknown): this;
    locals: Record<string, unknown>;
}

export interface NextFunction extends ExpressNextFunction{
    (err?: unknown): void;
}

export interface Application extends ExpressApplication{
    io?: Server;
    server?: HTTPServer;
}


// declare global {
//   namespace Express {
//     export interface Request {
//       context: Context;
//       files?: MultiPartFile[];
//       source?: Source;
//       io?: Socket;
//       _query: { sid: string };
//       currentUser?: Params;
//       aware: () => ({ io?: Socket; source?: Source; context: Context });
//     }
//   }
//   export interface Application {
//             io?: Server;
//             server?: HTTPServer;
//     }
// }

// export interface Request extends ExpressRequest {
//       context: Context;
//       files?: MultiPartFile[];
//       source?: Source;
//       io?: Socket;
//       _query: { sid: string };
//       currentUser?: Params;
//       aware: () => ({ io?: Socket; source?: Source; context: Context });
// }

export type { Socket, Server, HTTPServer };

export type RestHandler = (req: Request, res: Response, next?: NextFunction) => void | Promise<void>;
export type RestMiddleware = (req: Request, res: Response, next: NextFunction) => void | Promise<void>;
export type PreCreate = (req: Request) => Params;


export type HTTP_METHODS = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'options';
export type ConfigKeys = 'application' | 'bus' | 'ldap' | 'policy' | 'security' | 'smtp' | 'store' | 'view';
export type DBAware = {
    source?: Source;
}
export type RequestAware<T = any> = {
    source?: Source;
    io?: Socket;
    context: T;
}

export type IncludeMap = Params<1 | string>;
export type Result = {
    data?: Params;
    error?: string;
    recordCount?: number;
};


type PolicyValue = string | true | false | string[];

type GlobalPolicyConfig = {
    "*": PolicyValue;
}

type PolicyKey = '*' | `/${string}`;

type MethodPolicy = {
    [key in PolicyKey]?: PolicyValue;
}
export type PolicyConfig = GlobalPolicyConfig & {
    [key in HTTP_METHODS]?: MethodPolicy;
}

export type MongoUpdateType = "$set" | "$inc" | "$unset" | "$setOnInsert" | "$currentDate";

type UpdateKeys = {
    query: Params;
    data?: Params;
    upsert?: BoolType;
    includes?: string;
}
export type MongoUpdateOptions = UpdateKeys & {
    [key in MongoUpdateType]?: Params;
}

export type SqlUpdateOptions = {
    query: Params;
    data: Params;
    includes?: string;
}

export type UpdateOptions = SqlUpdateOptions | MongoUpdateOptions;
export type UpdateData<T = any> = {
    data?: T;
    error?: string;
}
export type DeleteData<T = Params> = UpdateData<T>;

export type DeleteOptions<T = any> = {
    query: Partial<T>;
};

export type FindOptions<T = any> = {
    includes?: string | string[] | 1;
    offset?: number;
    limit?: number;
    orderBy?: string;
    orderDirection?: "ASC" | "DESC" | "asc" | "desc";
    search?: string;
    beeSkipCount?: BoolType;
    relaxExclude?: BoolType;
    query?: Partial<T>;
}

export type CreateOptions<T = any> = {
    data: T;
    includes?: string;
    relaxExclude?: BoolType;
}
export type CreateData<T = any> = {
    data?: T;
    error?: string;
};

export type FindData<T = any> = {
    data?: T;
    recordCount?: number;
    error?: string;
};

export type DbFinalizer = {
    query: Params;
    includeMap: Params<string | 1>;
    relaxExclude?: BoolType;
    beeSkipCount?: BoolType
}

export type AfterData<T = any> = T[];
export type PubData<T = any> = T | T[];

export type ResolveData<T = any> = T | T[];
export type AppModel = {
    aware: () => DBAware;
    pipeline: () => Params[];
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
    schema: Base;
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
    orderDirection: "ASC" | "DESC";
    insertKey?: string;
}

export type Model<T extends Base = Base> = Partial<AppModel> & {
    schema: T;
};

// export 
type IORoute = {
    [key: string]: RestHandler;
}
export type IORoutes = {
    [key in HTTP_METHODS]: IORoute;
}

//method path is the key, ControllerRequest, the handler is the value
export type RouteConfig = Record<string, RestHandler[] | string>;

//controller name is the key, its Routes is the value
export type RouteMap = Record<string, RouteConfig>;



export type BoolType = true | false;

export type RedisStoreConfig = {
    host?: string;
    port?: number;
    user?: string;
    password?: string;
    url?: string;
    // flushOnStart?: boolean;
}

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
}

export type DB = any & { storeType: string; }
export type StoreConfigMap = Record<string, StoreConfig>;

// export 
type SocketType = "polling" | "websocket";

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
    allowedOrigins?: string[];
}

export type ViewConfig = {
    engine?: string;
    staticDir?: string;
    viewDir?: string;
    indexFile?: string;
}
export type LdapConfig = {
    host: string;
    port: number;
    user: string;
    password?: string;
}


export type Encrypt = {
    verify: (plain: string, hash: string) => Promise<boolean>;
    hash: (plain: string) => Promise<string | undefined>;
}
export type Token = {
    verify: (token: string) => Promise<Params | string | number | undefined>;
    sign: (load: Params) => Promise<string | undefined>;
}

export type CronConfig = {
    key: string;
    name: string;
    schedule: string;
    enabled: BoolType;
    immediate: BoolType;
    timeZone: string;
    task: () => void;
}

export type Resource = {
    name: string;
    value: string;
    id: number;
}

export type SMTPConfig = {
    sender: string;
    // templateFile?: string;
    host: string;
    port: number;
    secure?: BoolType;
    auth?: {
        user: string;
        pass: string;
    };
    tls?: {
        // do not fail on invalid certs
        rejectUnauthorized: BoolType,
    },
    maxConnections?: number;
    maxMessages?: number;
}

export type GetModel = (req: DBAware) => AppModel;

export type Modules = {
    controllers: RouteMap;
    policies: PolicyMap;
    plugins: Plugins;
    jobs: Jobs;
    middlewares: RestMiddleware[];
}

export type AddCronReturn = (() => void) | undefined;


type CronJobStatus = "stopped" | "running" | "disabled";
export type CronJob = {
    key: string;
    name: string;
    runner: ScheduledTask;
    status: CronJobStatus;
}

export type CronMaster = {
    length: number;
    init: (req: DBAware) => void;
    start: (cronKey: string) => BoolType;
    stop: (cronKey: string) => BoolType;
    evict: (cronKey: string) => BoolType;
    add: (cron: CronConfig) => AddCronReturn;
    stopAll: () => BoolType;
    dateToCronExpression: (expressionDate: Date) => string;
    has: (cronKey: string) => BoolType
}

// export type UseMailer = (smtpConfig: SMTPConfig) => SendMail;


// export type MailOptions = import('nodemailer/lib/mailer/index.js').Mail.Options & {
//     text?: string;
//     template?: string;
//     from?: string;
//     html?: string;
//     to: string;
//     subject: string;
//     data?: Params;
// }

export type EventHandler = (data: Params) => void;
export type EventBusOptions = {
    redisClient: import('redis').RedisClientType;
    profile: string;
}
export type EventBusType = {
    name: string;
    on: (eventName: string, fn: EventHandler) => () => void;
    once: (eventName: string, fn: EventHandler) => void;
    emit: (eventName: string, data: Params) => void;
    broadcast: (Params: Params) => void;
}

export type WorkerApp = () => void;

export type BeeQConfig = {
    redis: import('redis').RedisClientType;
    isWorker?: BoolType;
    getEvents?: BoolType,
    sendEvents?: BoolType,
    storeJobs?: BoolType,
    removeOnFailure?: BoolType,
    removeOnSuccess: BoolType,
    autoConnect: BoolType,
}

export type JobEvent = 'completed' | 'failed';
export type JobEventData = {
    completed: { jobId: string; returnvalue?: any; };
    failed: { jobId: string; failedReason: string; };
}
export type JobEventHandler = (data: JobEventData[JobEvent]) => void;

export type BeeQueueType = {
    addJob: (jobSpec: Params, tag?: string) => Promise<import('bullmq').Job>;
    processJob: (processor: (job: import('bullmq').Job) => Promise<any>) => void;
    on: (event: JobEvent, handler: JobEventHandler) => void;
}
export type DataPagerOptions<T = any> = {
    model: AppModel;
    params?: Params;
    includes?: string | string[] | 1;
    LIMIT?: number;
    debug?: BoolType;
    onPage: (data: T[], next?: () => void) => void;
};

export type DataPager = <T>(dataPagerOptions: DataPagerOptions<T>) => { start: () => Promise<void>; };
export type LoaderJob = {
    model: AppModel;
    from: string;
    to: string;
    includes?: string | 1;
    map?: string;
}
// export 
type Pipeline = Array<LoaderJob>;

export type DataLoaderOptions<T> = {
    name: string;
    input: ResolveData<T>;
    pipeline: Pipeline;
    debug?: true | false;
};
export type DataLoader = <T>() => (dataLoaderOptions: DataLoaderOptions<T>) => Promise<ResolveData<T>>;

export type RouteMethods = {
    get: (path: string, ...handler: RestHandler[]) => RouteMethods;
    post: (path: string, ...handlerOrPreCreate: (RestHandler | PreCreate)[]) => RouteMethods;
    put: (path: string, ...handler: RestHandler[]) => RouteMethods;
    destroy: (path: string, ...handler: RestHandler[]) => RouteMethods;
    patch: (path: string, ...handler: RestHandler[]) => RouteMethods;
    options: (path: string, ...handler: RestHandler[]) => RouteMethods;
    head: (path: string, ...handler: RestHandler[]) => RouteMethods;
}

export type IOSocketRequest = Params;

export type IORequest = {
    req: IOSocketRequest;
    cb: (payload: Params) => void;
    method: string;
    socket: Socket;
    ioRoutes: IORoutes;
}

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
}

export type ModelFactory = {
    store: StoreConfigMap;
    useSource: (source: string) => Source;
}

export type Components = {
    configuration: Configuration;
    modules: Modules;
    models: Models;
    dataSources: DataSource;
    ioRoutes: IORoutes;
}





export type Utils = {
    raa: (promise: Promise<Params>) => Promise<Result>;
    useDataLoader: DataLoader;
    useDataPager: DataPager;
    useCronMaster: CronMaster;
    useFetch: () => typeof useFetch;
    usePlugin: <T extends keyof Plugins>(name: T) => Plugins[T];
    useConfig: <T extends keyof Configuration>(config: T) => Configuration[T];
    useSource: (source: string) => Source;
    useToken: () => Promise<Token>;
    useEncrypt: () => Promise<Encrypt>;
    asArray: <T = any>(input: T | T[]) => T[];

}
export type Use = {
    captcha: () => RestMiddleware;
    excelExport: () => RestMiddleware;
    unlink: () => RestMiddleware;
    schema: (schema: Base) => RestMiddleware;
}

export type ToObjectId = (value: any) => any | any[];

export type WorkerState = {
    env: {
        APP_NAME: string;
        security: Params;
        BASE_DIR: string;
        UPLOAD_DIR: string;
        TEMPLATE_DIR: string;
        isMultitenant: BoolType;
        SECRET: string;
    },
    model: Models;
    // sendMail: (options: MailOptions) => Promise<import('nodemailer/lib/smtp-transport/index.js').SMTPTransport.SentMessageInfo>;
    useBus: () => EventBusType;
    useQueue: (queueName: string) => BeeQueueType;
    useWorker: (queueName: string) => BeeQueueType;
    useRedis: () => import('redis').RedisClientType;
    useJob: <T extends keyof Jobs>(name: T) => Jobs[T];
}
export type AppState = {
    env: {
        APP_NAME: string;
        security: Params;
        BASE_DIR: string;
        UPLOAD_DIR: string;
        TEMPLATE_DIR: string;
        isMultitenant: BoolType;
        SECRET: string;
        resources: Resource[];
        IO?: Server;
        APP_PORT: number;
        APP_HOST: string;
        MOUNT_PATH: string;
        PUBLIC_DIR: string;
        VIEW_DIR: string;
        STATIC_DIR: string;
    },
    model: Models;
    // sendMail: (options: MailOptions) => Promise<import('nodemailer/lib/smtp-transport/index.js').SMTPTransport.SentMessageInfo>;
    useBus: () => EventBusType;
    useQueue?: (queueName: string) => BeeQueueType;
    useWorker?: (queueName: string) => BeeQueueType;
    useRedis?: () => import('redis').RedisClientType;
}
