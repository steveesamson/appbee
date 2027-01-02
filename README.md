# appbee

appbee (Application Back-End Engine) is a TypeScript framework for REST and Socket.IO APIs on
Express. You describe modules (a model and a controller each) and configuration files; appbee
loads them, connects the databases, and serves validated CRUD routes with real-time change
broadcasts.

- **Models** for MongoDB and SQL (PostgreSQL, MySQL, SQLite, SQL Server, Oracle via knex) with one
  shared interface: `find`, `create`, `update`, `destroy`.
- **Routes** with default CRUD handlers, schema validation ([valibot](https://valibot.dev)) and
  read/write guards against operator injection and table-wide updates.
- **Real time**: model changes are broadcast over Socket.IO, scaled with a Redis adapter.
- **Background work**: BullMQ job queues, cron jobs and a worker process.
- **Migrations** for SQL and MongoDB, for one database or every tenant's.
- **Security helpers**: JWT tokens (HS256), scrypt password hashes, captchas, policies and
  multi-tenancy.

Requires Node.js 20.19 or later.

[Docs](https://steveesamson.github.io/appbee)

## Installation

```sh
npm install appbee
```

Install the drivers for the stores you use:

| Store      | Package                |
| ---------- | ---------------------- |
| MongoDB    | `mongodb`              |
| PostgreSQL | `pg`                   |
| MySQL      | `mysql2`               |
| SQLite     | `sqlite3`              |
| SQL Server | `tedious`              |
| Oracle     | `oracledb`             |
| Redis bus  | `redis` (5.1 or later) |

## Upgrading from 2.6

- `previousEncryptionKeys` in `config/security.ts` and `reencrypt` from `utils.useEncrypt()` are new:
  with them you can change `encryptionKey` while the app runs (see
  [Changing the encryption key](#changing-the-encryption-key)). If you had a setting of your own named
  `previousEncryptionKeys` on `core`, rename it.

## Upgrading from 2.5

- `req.rawBody` is new: the body exactly as it was sent, for checking a webhook's signature (see
  [Checking a webhook's signature](#checking-a-webhooks-signature)). If a middleware of yours sets a
  `rawBody` of its own, it can go.

## Upgrading from 2.4

- `migrate(base, { connection })` in an app without `useMultiTenant: true` now runs `migrations/core`. It
  used to run `migrations/tenant` in every app.
- An app without `useMultiTenant: true` that has a `migrations/tenant` folder now skips it with a warning,
  instead of stopping every command. It still stops when that is the only folder.
- `identify` in `config/tenants.ts` is new and optional: it names a tenant from the hostname, so sign-in
  can live in the multi-tenant app (see [Choosing the tenant from the hostname](#choosing-the-tenant-from-the-hostname)).

## Upgrading from 2.2

- `utils.usePlugin` is gone. Take `plugin` from `appState()` on the server, or from `workerState()` in
  the worker: `utils.usePlugin('acl')` becomes `plugin.acl`.
- `workerState().useJob` is gone. Take `job` from `workerState()`: `useJob('sendSms')` becomes
  `job.sendSms`.
- `Job` is a new type for the entries of `Jobs` (see [Jobs](#jobs)). Entries written as function types
  still work.

## Upgrading from 2.1

- `secret` in `config/security.ts` is now `tokenSecret`. Rename it and keep its value, so tokens already
  issued stay valid. `secret` still works, with a deprecation warning at start-up. Don't leave both with
  different values: the app stops rather than pick one.
- `utils.useEncrypt` is now `utils.useHash`, with the same `hash` and `verify`; rename it where you hash
  passwords. Stored hashes still verify. The type `Encrypt` is now `Hash`.
- `utils.useEncrypt` is a new function, with `encrypt` and `decrypt` (see Encrypted fields). Code that
  isn't renamed fails with `hash is not a function` or `verify is not a function`.
- appbee now reads `tokenSecret` and `encryptionKey` in `config/security.ts`. If you had a setting of
  your own with either name, rename it.

## Upgrading from 2.0

2.1.0 moves Redis to node-redis 5 and BullMQ 6, and keys `config/security.ts` by tenant. Apps
without `config/bus.ts` can skip the first three points.

- Install `redis` 5.1 or later; node-redis 4 no longer works. `config/bus.ts` takes the same fields
  as before.
- Job queues and workers run on the app's `redis` client (each opens its own connection from it),
  so `ioredis` is no longer installed with appbee.
- If Redis can't be reached at start-up (a wrong password, an unknown host), `serve` and `work`
  retry for about 6 seconds and then fail with the cause, instead of waiting forever.
- On GET, `req.context.includes` can be `1` (every field) as well as a string. Code that treats it
  as a string, such as `includes.split(',')`, needs a `typeof` check first.
- A Socket.IO request sends its body as `body` instead of `data`:
  `socket.emit('post', { path: '/posts', body: { data: { title: 'Hello' } } })`. A message's `data`
  is no longer read, so clients that sent `{ path, data: { data: ... } }` rename `data` to `body`.
- `config/security.ts` puts its settings under `core`: `defineSecret({ core: { tokenSecret, ... } })`.
  A multi-tenant app can add a key per tenant for its own settings, read with `utils.useSecurity`
  (see config/security.ts). A flat file, `defineSecret({ secret, ... })`, still works as `core` and
  logs a deprecation warning at start-up.

## Upgrading from 1.x

2.0.0 changes what clients receive and tightens defaults that used to leave apps open. Check each
group below against your app.

**Responses**

- Errors are answered with a real HTTP status code instead of 200: 400 for bad input, 401 or 403
  from policies (`false`, the built-in deny, now answers 403), 404 when nothing matched, 409 for a
  duplicate key and 500 otherwise. The body is still `{ error }`, so clients that branch on
  `status === 200` need to look at the status instead.
- A 500 carries a generic message unless `NODE_ENV` is `development`. Invalid JSON answers 400 and
  an unknown path answers a JSON 404.

**Models**

- `find` returns at most 1000 records unless you pass `limit` (`limit: 0` for all), sorted by the
  key. REST requests are capped at 1000 records.
- `update` answers 400 when `data` is empty and 404 when nothing matches. SQL models take values in
  `data` only: `$set`, `$inc` and the other MongoDB operators answer 400. Both models accept
  `upsert: true`.
- `destroy` returns the deleted records, or 404 when nothing matches, on both MongoDB and SQL.
- Update and delete refuse an empty filter; REST update and delete also need an equality condition
  and may not filter on object values.
- A SQL model's `pipeline(q)` receives the knex query builder, and runs on the count as well.
- `search` ignores case and treats `%`, `_` and other wildcard characters literally.

**Security**

- Tokens expire after a day. Set `tokenExpiresIn` on `core` in `config/security.ts` (`'7d'`, a
  number of seconds, or `false` for tokens that never expire).
- Tokens are signed and checked with HS256 only. A `tokenSecret` shorter than 32 characters stops the
  server when `NODE_ENV` is `production`, and logs a warning otherwise.
- The tenant comes only from a verified token, or from `identify` in `config/tenants.ts`, never from
  the request body or query.
- Model changes reach only sockets that connected with a valid token, and in a multi-tenant app only
  sockets of the same tenant. `publicBroadcasts: true` in `config/application.ts` sends
  single-tenant changes to every socket again.
- `use.captcha()` answers `{ data, token }` instead of exposing the answer; check it with
  `use.verifyCaptcha()` (see Captchas).

**Server defaults**

- CORS is off: list the browser origins that may call the API in `allowedOrigins`, or `'*'` for any.
- Static files are served only from `staticDir` in `config/view.ts`, which must be inside the app.
  Without `view.ts` nothing is served; 1.x served the app folder itself, config included.
- `trustProxy` (Express's "trust proxy") is off, and `methodOverride: true` turns
  `X-HTTP-Method-Override` back on.
- Request bodies are limited to 1 MiB and uploads to 10 files of 10 MiB; raise them with
  `bodyLimit` and `uploadLimits`.
- The server listens on the configured `host` only.

**Routes and workers**

- `post` sorts its functions explicitly: `(req, res, next)` middleware is no longer dropped, and
  unclear argument lists throw at start-up. Mark pre-create routines with `definePreCreate`.
- Crons with `enabled: false` no longer run.

**Dependencies**

- Node.js 20.19 or later.
- `mongodb` (7.8 or later) and `redis` (5.1 or later, since 2.1.0) are optional peer dependencies:
  install them when you use MongoDB or `config/bus.ts`. Queues (bullmq 6) use the same `redis`
  client.

**New in 2.0.0**: the `define*` helpers for config files, `definePreCreate`, `close(app)` and
`closeWorker()` for a clean shutdown, SQL `upsert`, and `log`, `setLogger` and `APPBEE_LOG_LEVEL`
for logging.

## Application layout

```
my-app/
  index.ts           the REST and Socket.IO server: serve()
  worker.ts          the background worker: work() (optional)
  config/            one file per setting, each exporting a define* call
    application.ts   defineApp: name, host, port, CORS origins, limits
    store.ts         defineStore: named database connections ("core" is the default)
    security.ts      defineSecret: token and encryption secrets, and your own settings per tenant
    tenants.ts       defineTenants: finds tenants while a multi-tenant app runs (optional)
    policy.ts        definePolicy: which policies guard which routes
    bus.ts           defineBus: Redis, for the worker, job queues and scaled sockets (optional)
    view.ts          defineView: the static files folder (optional)
    smtp.ts          defineSmtp: mail server settings for your code (optional)
    ldap.ts          defineLDAP: directory settings for your code (optional)
  modules/
    users/
      model.ts       defineModel: schema, store, keys, search paths, excludes
      controller.ts  Route('Users', '/users') and its handlers
  migrations/        database changes, a folder per connection (see Migrations)
  policies/          request guards named in config/policy.ts
  middlewares/       handlers that run before every route
  plugins/           shared helpers, available to the server and the worker
  jobs/              job functions the worker runs from a queue
  crons/             defineCron schedules that the worker adds
```

Every folder is optional except `config/` and `modules/`. Each folder in `modules/` needs a
`controller.ts`, or the server doesn't start; for a model without routes, put `export {};` in it. A module
without a `model.ts` is fine: its routes have handlers of their own. When `NODE_ENV` is `development` appbee
loads the `.ts` files directly; otherwise it loads the compiled `.js` files, so run it from your
build output in production.

## Server and worker

![The server handles clients, the worker runs jobs and crons. They exchange jobs and events through Redis, and both use the databases.](diagrams/server-and-worker.svg)

The server loads `config/`, the models, middlewares, policies, controllers and plugins, then
serves every route over HTTP and Socket.IO:

```ts
// index.ts
import { serve, close } from 'appbee';

const app = await serve(import.meta.dirname);

process.on('SIGTERM', async () => {
	await close(app); // stops accepting requests, then closes sockets, queues and database pools
	process.exit(0);
});
```

`serve(base, { port })` overrides the configured port, which helps in tests (`port: 0` picks a free
one).

The worker is a separate process for queued jobs and cron schedules. It loads `config/`, the
models, plugins and jobs (not the routes) and needs `config/bus.ts`. It calls your function once
everything is connected:

```ts
// worker.ts
import { work, workerState, closeWorker, utils } from 'appbee';
import nightlyReport from './crons/nightly-report.js';

await work(import.meta.dirname, () => {
	const { useWorker, job } = workerState();
	const { add } = utils.useCronMaster;

	// Run jobs from the "sms" queue with the sendSms function in jobs/.
	const smsWorker = useWorker('sms');
	smsWorker.processJob(async ({ data }) => {
		await job.sendSms(data);
	});

	// Schedules are added here; appbee does not load crons/ on its own.
	add(nightlyReport);
});

process.on('SIGTERM', async () => {
	await closeWorker(); // running jobs finish first
	process.exit(0);
});
```

Each process has its own state. On the server, `appState()` holds the models, plugins, queues,
bus and settings. In the worker, take them, and the jobs, from `workerState()`: `appState()` belongs to the server
and is empty there. Jobs, crons and anything else the worker runs use `workerState()`.

### What the state holds

`appState()` on the server and `workerState()` in the worker give the same things, except where noted:

| Key               | What it is                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `model`           | The models, by name: `model.Posts(req)` (see [Models](#models))                             |
| `plugin`          | The functions in `plugins/` (see [Plugins](#plugins))                                       |
| `job`             | The functions in `jobs/`; worker only (see [Jobs](#jobs))                                   |
| `env`             | Settings and folders, listed below                                                          |
| `useBus()`        | Events and broadcasts (see [Events between processes](#events-between-processes))           |
| `useQueue(name)`  | A queue to add jobs to; on the server only with `config/bus.ts`                             |
| `useWorker(name)` | The other end of a queue, which runs its jobs                                               |
| `useRedis()`      | The Redis client; on the server only with `config/bus.ts` (see [Using Redis](#using-redis)) |

`env` saves you from building paths or reading the configuration again:

| `env` key                              | Value                                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------- |
| `APP_NAME`                             | `appName` in `config/application.ts`                                             |
| `BASE_DIR`                             | The folder given to `serve` or `work`                                            |
| `TEMPLATE_DIR`                         | `templateDir` in `config/application.ts`, inside `BASE_DIR`                      |
| `UPLOAD_DIR`                           | The upload folder; see the note below                                            |
| `isMultitenant`                        | Whether `useMultiTenant` is `true`                                               |
| `APP_HOST`, `APP_PORT`, `MOUNT_PATH`   | Server only: where it listens, with the port it really got, and `mountRestOn`    |
| `PUBLIC_DIR`, `STATIC_DIR`, `VIEW_DIR` | Server only: the static folder as a full path and as configured, and the views'  |
| `resources`                            | Server only: `{ id, name, value }` for each module with a controller, and `Core` |
| `IO`                                   | Server only: the Socket.IO server                                                |

```ts
// jobs/send-invoice.ts: fills templates/invoice.html, with templateDir: 'templates'
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { log, workerState, type Job } from 'appbee';

type Invoice = { customer: string; total: string };

export const sendInvoice: Job<Invoice> = async ({ customer, total }) => {
	const { env } = workerState();
	const template = await readFile(join(env.TEMPLATE_DIR, 'invoice.html'), 'utf8');
	const html = template.replaceAll('{customer}', customer).replaceAll('{total}', total);
	log.info(`${env.APP_NAME}: invoice for ${customer}, ${html.length} characters`);
};

declare global {
	interface Jobs {
		sendInvoice: Job<Invoice>;
	}
}
```

`resources` suits a screen where an admin picks what a role may reach:

```ts
// modules/resources/controller.ts
import { Route, StatusCodes, appState } from 'appbee';

const { get } = Route('Resources', '/resources');

get('/', (_req, res) => {
	const { env } = appState();
	res.status(StatusCodes.OK).json({ data: env.resources });
	// [{ name: 'Posts', value: 'posts', id: 1 }, ..., { name: 'Core', value: 'core', id: 4 }]
});
```

- Call `appState()` and `workerState()` inside handlers, jobs and functions. At the top of a module they
  are still empty.
- `UPLOAD_DIR` differs: on the server it is `staticDir` plus `uploadDir` (`public/uploads`), in the
  worker `uploadDir` alone (`uploads`). To read an upload in a job, send its full path in the job's data.
- `env` also holds the secrets of `config/security.ts`. Never send it whole to a client.

**Types for your models.** With `NODE_ENV=development`, `serve` and `work` write
`types/extensions.d.ts` in your app's folder. It declares every model, so `model.Posts` is known to
TypeScript, and is written again when you add one. Let `tsconfig.json` include it and commit it; don't
edit it. Your plugins and jobs declare themselves, as shown under Plugins and Jobs.

## Configuration

Each file in `config/` default-exports a `define*` call. The `define*` functions only add types;
read any configuration at run time with `utils.useConfig('store')`, `utils.useConfig('smtp')` and so
on.

### config/application.ts

```ts
import { defineApp } from 'appbee';

export default defineApp({
	appName: 'Shop',
	host: '0.0.0.0',
	port: 8000,
	spa: false,
	ioTransport: ['websocket', 'polling'],
	useMultiTenant: false, // a database per tenant: see Multi-tenancy
	mountRestOn: '/api', // optional prefix for every route: /api/users
	allowedOrigins: ['https://shop.example.com'], // CORS for browsers; '*' for any. Default: none
	trustProxy: 1, // trust one proxy's X-Forwarded-* headers. Default: none
	methodOverride: false, // accept X-HTTP-Method-Override on POST. Default: false
	publicBroadcasts: false, // broadcast model changes to sockets without a token. Default: false
	bodyLimit: 1024 * 1024, // largest JSON or form body, in bytes. Default: 1 MiB
	uploadDir: 'uploads', // inside view.staticDir
	uploadLimits: { fileSize: 10 * 1024 * 1024, files: 5 }
});
```

### config/store.ts

Name each connection; a model picks one with `store`, and `core` is the default. `core` is the only
one an app needs: add others for models that name them, or for tenants you list here (see
Multi-tenancy). SQL stores use knex, so install the driver for each type you use.

```ts
import { defineStore } from 'appbee';

export default defineStore({
	core: {
		type: 'pg', // or 'mysql', 'mysql2', 'mssql', 'oracledb', 'sqlite3'
		host: 'localhost',
		port: 5432,
		user: 'shop',
		password: process.env.DB_PASSWORD,
		database: 'shop'
	},
	catalog: {
		type: 'mongodb',
		connectionString: process.env.MONGO_URL, // or host, port, user and password
		database: 'catalog'
	},
	cache: {
		type: 'sqlite3',
		database: './data/cache.db' // the file name; ':memory:' when left out
	}
});
```

### config/security.ts

```ts
import { defineSecret } from 'appbee';

export default defineSecret({
	core: {
		tokenSecret: process.env.APP_SECRET!, // at least 32 random characters; shorter stops production
		tokenExpiresIn: '2h', // seconds, a duration such as '2h', or false. Default: '1d'
		encryptionKey: process.env.APP_ENCRYPTION_KEY // only for utils.useEncrypt; also 32 or more
	}
});
```

`core` is required, and it alone holds `tokenSecret`, `tokenExpiresIn`, `encryptionKey` and
`previousEncryptionKeys`: one secret signs and checks the tokens of every tenant, and one key encrypts for all of them (see Encrypted
fields). Add your own settings next to them, and in a multi-tenant app give each tenant a key of its
own, named as in `config/store.ts`. appbee doesn't read your settings; it hands them back with
`utils.useSecurity`. Give their shape as the type argument, leaving out appbee's own:

```ts
import { defineSecret } from 'appbee';

type Settings = { payments: { apiKey: string } };

export default defineSecret<Settings>({
	core: {
		tokenSecret: process.env.APP_SECRET!,
		payments: { apiKey: process.env.CORE_PAYMENTS_KEY! }
	},
	acme: { payments: { apiKey: process.env.ACME_PAYMENTS_KEY! } },
	globex: { payments: { apiKey: process.env.GLOBEX_PAYMENTS_KEY! } }
});
```

`utils.useSecurity<Settings>(tenant)` returns one key's settings, on the server and in the worker:

```ts
// modules/orders/controller.ts
import { Route, StatusCodes, utils } from 'appbee';
import { chargeCard } from '../../lib/payments.js'; // your own payments client

type Settings = { payments: { apiKey: string } };

const { post } = Route('Orders', '/orders');

post('/pay', async (req, res) => {
	const { payments } = utils.useSecurity<Settings>(req.context.tenant);
	const receipt = await chargeCard(payments.apiKey, req.context.data);
	res.status(StatusCodes.OK).json({ data: receipt });
});
```

- A single-tenant app always gets `core`, whatever tenant is passed, or with none:
  `utils.useSecurity()`. Other keys are ignored.
- A multi-tenant app gets the named tenant's settings, never `core`'s in their place. It throws when
  no tenant is passed, or when `config/security.ts` has no key for it. A tenant only needs a key if
  your code reads its settings. One found through `config/tenants.ts` can bring its settings with
  it (see Adding tenants without a restart).
- `tokenSecret`, `tokenExpiresIn`, `encryptionKey` or `previousEncryptionKeys` on a tenant stops the app at start-up: appbee uses
  `core`'s.
- Call it inside handlers, jobs and functions, after `serve` or `work` has loaded the
  configuration; before that it throws.
- `secret`, the name of `tokenSecret` before 2.2, still works and logs a deprecation warning at
  start-up. With both, their values must be the same, or the app stops.
- The flat form of 2.0, `defineSecret({ secret, tokenExpiresIn, ... })`, still works: it is read as
  `core`, and logs a deprecation warning at start-up.

### config/policy.ts

```ts
import { definePolicy } from 'appbee';

export default definePolicy({
	'*': 'isSignedIn', // every route that no rule below covers
	get: {
		'*': true, // every GET is open...
		'/users/me': 'isSignedIn' // ...except this one
	},
	post: {
		'/auth/login': true,
		'/users': ['isSignedIn', 'isAdmin']
	},
	delete: {
		'*': 'isSignedIn, isAdmin'
	}
});
```

- A value is a policy name, a comma-separated list or an array of names from `policies/`, `true`
  (allow) or `false` (deny).
- The most specific rule wins: the route's own entry, then its method's `'*'`, then the top-level
  `'*'`. Without a top-level `'*'`, every route without a rule is denied.
- Route keys are written as the controller declares them, mount point included and `mountRestOn`
  left out: `'/users/:id?'`.

### config/bus.ts

Redis for the worker, job queues, cross-process events and Socket.IO across several servers:

```ts
import { defineBus } from 'appbee';

export default defineBus({
	host: '127.0.0.1',
	port: 6379,
	password: process.env.REDIS_PASSWORD
}); // or { url: 'redis://user:password@host:6379' }
```

Install `redis` 5.1 or later. The bus, job queues, captchas and the Socket.IO adapter share this one
client; each queue, worker and event stream opens its own connection from it. If Redis can't be
reached at start-up (a wrong password, an unknown host), `serve` and `work` retry for about 6
seconds, then fail with the cause. Once connected, they reconnect after a Redis restart.

### config/view.ts

```ts
import { defineView } from 'appbee';

export default defineView({
	staticDir: 'public', // served as static files; it may not be the app folder itself
	viewDir: 'views' // available as appState().env.VIEW_DIR
});
```

Without `view.ts` no static files are served.

### config/smtp.ts and config/ldap.ts

appbee keeps these settings for your own code; it does not send mail or query a directory itself.

```ts
// config/smtp.ts
import { defineSmtp } from 'appbee';

export default defineSmtp({
	sender: 'Shop <no-reply@shop.example.com>',
	host: 'smtp.example.com',
	port: 465,
	secure: true,
	auth: { user: 'no-reply@shop.example.com', pass: process.env.SMTP_PASSWORD! }
});
```

```ts
// config/ldap.ts
import { defineLDAP } from 'appbee';

export default defineLDAP({
	host: 'ldap.example.com',
	port: 389,
	user: 'cn=reader,dc=example,dc=com',
	password: process.env.LDAP_PASSWORD
});
```

Read them where you need them: `const smtp = utils.useConfig('smtp')`.

### Reading configuration

`utils.useConfig(name)` returns the default export of `config/<name>.ts`, as written, in the server
and the worker alike. It's typed for appbee's files: `application`, `store`, `tenants`,
`security`, `policy`, `bus`, `view`, `smtp` and `ldap`.

```ts
// jobs/welcome.ts
import { log, utils, type Job } from 'appbee';
import { mailer } from '../lib/mailer.js'; // your own mail client

type Welcome = { email: string };

export const sendWelcome: Job<Welcome> = async ({ email }) => {
	const smtp = utils.useConfig('smtp');
	if (!smtp) {
		log.warn('config/smtp.ts is missing: no welcome e-mail sent.');
		return;
	}
	const { appName } = utils.useConfig('application');
	await mailer.send({ from: smtp.sender, to: email, subject: `Welcome to ${appName}` });
};

declare global {
	interface Jobs {
		sendWelcome: Job<Welcome>;
	}
}
```

```ts
const { appName } = utils.useConfig('application'); // 'Shop'
const { tokenExpiresIn } = utils.useConfig('security').core; // '2h'
const tenants = Object.keys(utils.useConfig('store')); // ['core', 'acme', 'globex']
```

- A file that doesn't exist gives `undefined`: check `smtp`, `ldap`, `view` and `bus` before use.
- The configuration is loaded by `serve` and `work`. Call `useConfig` inside handlers, jobs, crons and
  functions, not at the top of a module, where it runs before loading and gives `undefined`.
- It returns the settings with their secrets (`tokenSecret` and `encryptionKey` in `security.core`,
  store passwords, SMTP credentials). Send clients only the fields they need, never a whole
  configuration.
- Extra keys in a config file are kept and returned as written. Read your own settings in
  `config/security.ts` with `utils.useSecurity` instead, which picks the tenant's (see
  config/security.ts).

Every file in `config/` is loaded, your own included, so `config/payments.ts` is
`utils.useConfig('payments')` at run time. TypeScript only knows appbee's names; for your own
files, import the file instead, which keeps its type:

```ts
// config/payments.ts
export default { currency: 'NGN', provider: 'paystack' };
```

```ts
// modules/orders/controller.ts
import payments from '../../config/payments.js';

const currency = payments.currency; // 'NGN', typed
```

## Models

```ts
// modules/users/model.ts
import { defineModel, v } from 'appbee';

const schema = v.object({
	id: v.number(),
	email: v.pipe(v.string(), v.email()),
	name: v.string(),
	password: v.string()
});

export default defineModel<typeof schema>({
	schema,
	store: 'core', // a key of config/store.ts
	insertKey: 'id',
	uniqueKeys: ['id', 'email'],
	searchPath: ['name', 'email'],
	excludes: ['password'], // never returned to clients
	transients: ['confirm'] // accepted but never stored or used in filters
});
```

Use a model from a handler through the `model` that `appState()` holds:

```ts
const { model } = appState();
const Users = model.Users(req);

await Users.find({ query: { 'age >=': 18 }, search: 'ann', limit: 20, orderBy: 'name' });
await Users.create({ data: { email: 'a@x.com', name: 'Ann' } });
await Users.update({ query: { email: 'a@x.com' }, data: { name: 'Anne' } });
await Users.destroy({ query: { id: 7 } });
```

Every call returns `{ data, recordCount?, error?, status? }`, where `status` is the HTTP status
of an error (400, 404, 409...). A filter on a unique key returns one record; any other filter
returns a list.

- **Filters** take operators as key suffixes: `>`, `>=`, `<`, `<=`, `!=` (or `<>`), and `~` for
  "not in". An array value means "in".
- **find** returns 1000 records unless `limit` says otherwise (`limit: 0` for all), sorted by the
  key. `search` matches any word on any `searchPath`, ignoring case. `includes: "name,email"`
  selects columns (the key is always included). `relaxExclude: true` returns the `excludes` fields
  as well, for that call only, such as a password hash to check at sign-in; requests can't set it.
- **update** returns the updated records, or 404 when nothing matches. With `upsert: true` a
  filter that matches nothing inserts a new record. MongoDB models also take `$set`, `$inc`,
  `$unset`, `$setOnInsert` and `$currentDate`; SQL models take values in `data` only.
- **destroy** returns the deleted records, or 404 when nothing matches.
- **pipeline** customises every find: a MongoDB model returns extra aggregation stages, a SQL model
  receives the knex query builder. It is mostly used on SQL. See [Pipelines](#pipelines).
- **resolveResult** receives the records every find returns, before they are sent, and adds
  fields from related records with the data loader. It is the usual way to load related records on
  MongoDB. See [Loading related records](#loading-related-records).

On MongoDB, declare the key, and any field that holds an ObjectId, with `x.objectId()`. Request
values are strings, and the schema turns them into ObjectIds, in route parameters too: with
`v.string()`, `GET`, `PUT`, `PATCH` and `DELETE /notes/:id` match nothing. Your own model calls (in handlers that skip validation, jobs, plugins) get values
as you pass them, so convert ids there with `new ObjectId(id)` from `mongodb`:

```ts
// modules/notes/model.ts, on a MongoDB store
import { defineModel, v, x } from 'appbee';

const schema = v.object({
	id: x.objectId(),
	title: v.string(),
	author_id: v.optional(x.objectId()),
	summary: v.optional(v.string())
});

export default defineModel<typeof schema>({
	schema,
	store: 'docs',
	insertKey: 'id',
	uniqueKeys: ['id']
});
```

Records come back with `id` as a string on MongoDB and as the column's value (usually a number) on
SQL.

`x.objectId()` accepts only a 24-character hex string and gives an `ObjectId`. Pass it a message to
replace valibot's own, which reads `Invalid objectId: Expected unknown but received "nope"`:

```ts
author_id: x.objectId('author_id must be a user id'),
```

### Record types with `Infer`

`Infer<typeof schema>` is the type of one record, for your own functions, jobs and plugins:

```ts
// modules/users/model.ts
import { defineModel, v, type Infer } from 'appbee';

const schema = v.object({
	id: v.number(),
	email: v.pipe(v.string(), v.email()),
	name: v.string()
});
export type User = Infer<typeof schema>; // { id: number; email: string; name: string }

export default defineModel<typeof schema>({ schema, insertKey: 'id', uniqueKeys: ['id', 'email'] });
```

```ts
// plugins/greeting.ts
import type { User } from '../modules/users/model.js';

export const greeting = (user: Pick<User, 'name'>): string => `Hello, ${user.name}`;

declare global {
	interface Plugins {
		greeting: (user: Pick<User, 'name'>) => string;
	}
}
```

### Pipelines

A model's `pipeline` adds to the query of every find: joins, computed fields, extra conditions.
Both examples below return each post with its author's `username` as `author`, and hide posts
marked `deleted`.

The pipeline is mostly used on SQL, where a join is the natural way to read related rows. On
MongoDB, load related records in the model's `resolveResult` with the data loader instead (see
[Loading related records](#loading-related-records)), and keep a `$lookup` pipeline for when a
request must filter or sort on a related field.

On a SQL store, `pipeline(q)` receives the knex query builder:

```ts
// modules/posts/model.ts
import { defineModel, v, type SqlPipeline } from 'appbee';

const schema = v.object({
	id: v.number(),
	title: v.string(),
	author_id: v.number(),
	deleted: v.boolean()
});

const pipeline: SqlPipeline = (q) => {
	q.leftJoin('users', 'users.id', 'posts.author_id')
		.select('users.username as author') // added to posts.*, not instead of it
		.where('posts.deleted', false);
};

export default defineModel<typeof schema>({
	schema,
	store: 'blog',
	insertKey: 'id',
	uniqueKeys: ['id'],
	pipeline
});
```

- It runs twice per find, on the records query and on the count, so it must do the same each time.
- Leave `orderBy`, `limit` and `offset` to `find`, which applies them after the pipeline.
- Prefer `leftJoin`: an inner join drops posts with no author. A one-to-many join (posts to
  comments) repeats posts and inflates `recordCount`.
- Name each column's table (`posts.deleted`). appbee does so for its own filters and sorting.
- Request filters apply to the model's own table only: `?author=ann` does not filter on the
  joined column. Put conditions on joined tables in the pipeline.
- A selected alias is returned even when `includes` lists other columns.

On a MongoDB store, `pipeline()` returns aggregation stages:

```ts
// modules/posts/model.ts
import { defineModel, v, x, type MongoPipeline } from 'appbee';

const schema = v.object({
	id: x.objectId(),
	title: v.string(),
	author_id: x.objectId(), // stored as an ObjectId, so $lookup matches users._id
	deleted: v.boolean()
});

const pipeline: MongoPipeline = () => [
	{ $match: { deleted: false } },
	{ $lookup: { from: 'users', localField: 'author_id', foreignField: '_id', as: 'authorDoc' } },
	{ $unwind: { path: '$authorDoc', preserveNullAndEmptyArrays: true } },
	{ $addFields: { author: '$authorDoc.username' } },
	{ $project: { authorDoc: 0 } }
];

export default defineModel<typeof schema>({
	schema,
	store: 'blog',
	insertKey: 'id',
	uniqueKeys: ['id'],
	pipeline
});
```

- The stages run after the request's filter and before sorting, paging and counting, so a
  `$match` here lowers `recordCount` too.
- Leave `$sort`, `$skip` and `$limit` to `find`, which applies them after the pipeline.
- Keep `preserveNullAndEmptyArrays: true` on `$unwind`, or posts with no author are dropped.
- Unlike SQL, a field the pipeline adds is left out when `includes` lists columns: ask for it, as
  in `includes=title,author`.

#### Where the pipeline runs

The pipeline shapes what `find` returns, wherever it is called from: `GET` routes, your own
handlers, the data loader and the pager. `create`, `update` and `destroy` also answer through
`find`, so their results carry the pipeline's fields (here `author`), and so do the socket
broadcasts made from them. The pipeline never decides which records they write:

| Call      | Records written                                 | Result                                     |
| --------- | ----------------------------------------------- | ------------------------------------------ |
| `create`  | the new records                                 | the new records, read again through `find` |
| `update`  | those matching the filter, without the pipeline | those records, read again through `find`   |
| `destroy` | those matching the filter, without the pipeline | those records, read through `find` first   |

A condition in the pipeline, like `deleted = false` above, therefore hides records from reads
only. When it hides a record a write touched, the write still happens but its result leaves the
record out:

```ts
const { model } = appState();
const Posts = model.Posts(req);

await Posts.create({ data: { title: 'Draft', author_id: 1, deleted: true } });
// The post is inserted, but the result has no data: POST /posts answers 500.

await Posts.update({ query: { id: 7 }, data: { deleted: true } });
// Post 7 is updated, but the result has no data: PUT /posts/7 answers 404 and nothing is broadcast.

await Posts.destroy({ query: { id: 8 } }); // post 8 was already marked deleted
// Post 8 is deleted from the store, but the result has no data: DELETE /posts/8 answers 404.
```

To keep writes away from the records the pipeline hides, give the writes the same condition. On
default routes, a guard adds it to the filter and a pre-create routine sets it on new records:

```ts
// modules/posts/controller.ts
import {
	Route,
	definePreCreate,
	type RequestHandler,
	type PutContext,
	type DeleteContext
} from 'appbee';

const { post, put, destroy } = Route('Posts', '/posts');

const liveOnly: RequestHandler = (req, _res, next) => {
	const context = req.context as PutContext | DeleteContext;
	context.query = { ...context.query, deleted: false };
	next?.();
};

post(
	'/',
	definePreCreate(() => ({ deleted: false }))
);
put('/:id', liveOnly); // a deleted post answers 404 and is left as it is
destroy('/:id', liveOnly);
```

In your own handlers, add the condition to the query:
`Posts.update({ query: { id: 7, deleted: false }, data })`.

A `PUT` that sets `deleted: true` still answers 404, because the pipeline hides the post once it is
updated. To mark posts deleted, write a handler of its own that answers with the post as it was.

### Hooks after a write

`postCreate`, `postUpdate` and `postDestroy` run after the default routes have written, for work that
follows every change: an activity log, a cache to clear, an e-mail to queue. Each receives the request and
a list of the records, even when there is only one:

```ts
// modules/posts/model.ts
import {
	appState,
	defineModel,
	log,
	v,
	type AfterData,
	type Infer,
	type RequestAware
} from 'appbee';

const schema = v.object({ id: v.number(), title: v.string() });
type Post = Infer<typeof schema>;

const record = async (req: RequestAware, action: string, posts: AfterData<Post>) => {
	const { model } = appState();
	const Activities = model.Activities(req); // on the request's connection: its tenant's, say
	for (const { id, title } of posts) {
		const { error } = await Activities.create({ data: { action, postId: id, title } });
		if (error) log.error(`Could not record '${action}' of post ${id}: ${error}`);
	}
};

export default defineModel<typeof schema>({
	schema,
	insertKey: 'id',
	uniqueKeys: ['id'],
	postCreate: (req, posts) => record(req, 'create', posts),
	postUpdate: (req, posts) => record(req, 'update', posts),
	postDestroy: (req, posts) => record(req, 'destroy', posts)
});
```

- They run for the default `post`, `put`, `patch` and `destroy` routes, over HTTP and the socket, and when
  your own handler calls `publishCreate`, `publishUpdate` or `publishDestroy` (see
  [Realtime](#realtime)). Calling `create`, `update` or `destroy` on a model doesn't run them.
- `Activities` above is a module of its own, with a `model.ts` and a `controller.ts`.
- The answer doesn't wait for them, and they can't change it.
- An error a hook throws is logged as `Posts: postCreate failed:`. The record stays written, and sockets
  are still told. Model calls don't throw; they give `{ error }`, so check it, as above.
- `req` holds `source`, `context` and, for a socket request, `io`. It has no `currentUser`: to store who
  made a change, set it on the record in a pre-create routine or your own handler.

## Connections

appbee opens one connection for each entry in `config/store.ts` when it starts, and
`utils.useSource(name)` returns it, to give to a model as `{ source }`. During a request appbee picks the
connection itself (`core`, or the tenant's), which is why `appState().model.Posts(req)` just works.
Outside a request, in the worker, a cron or a plugin, a single-tenant app's models use `core`:

```ts
// jobs/archive.ts
import { workerState } from 'appbee';

export const countPosts = async (): Promise<number | undefined> => {
	const { model } = workerState();
	const Posts = model.Posts({}); // core; the same as { source: utils.useSource('core') }
	const { recordCount } = await Posts.find({ query: {}, limit: 1 });
	return recordCount;
};

declare global {
	interface Jobs {
		countPosts: () => Promise<number | undefined>;
	}
}
```

- Pass `{ source: utils.useSource(name) }` to use another connection.
- A multi-tenant app has no default: outside a request, pass the tenant's connection, from
  `await utils.useTenant(tenant)`, or the model throws when called (`context.db is not a function`).
  See Multi-tenancy.
- A model with its own `store` (see Models) always uses that connection and ignores the one you
  pass, so `model.Plans({})` works anywhere. It doesn't change the request either:
  `model.Plans(req)` followed by `model.Posts(req)` still gives `Posts` the tenant's connection.
- `useSource` is for the fixed connections in `config/store.ts`, such as `core` or `archive`, and
  returns `undefined` for any other name. For a tenant, use `useTenant`, wherever the tenant is set up.

The same model can read another connection of the same kind. With an `archive` database beside
`core`:

```ts
// config/store.ts
export default defineStore({
	core: {
		type: 'pg',
		host: 'db',
		database: 'shop',
		user: 'shop',
		password: process.env.DB_PASSWORD
	},
	archive: {
		type: 'pg',
		host: 'db',
		database: 'shop_archive',
		user: 'shop',
		password: process.env.DB_PASSWORD
	}
});
```

```ts
const live = model.Posts({ source: utils.useSource('core') });
const old = model.Posts({ source: utils.useSource('archive') });
const { data: oldPosts } = await old.find({ query: { year: 2019 } });
```

Query a connection through a model's `find`, `create`, `update` and `destroy`, which apply its
schema, `excludes`, pipeline and broadcasts. To count records, read `recordCount`:

```ts
// Events has store: 'events' in its model, so it needs no source
const { model } = workerState();
const Events = model.Events({});
const { recordCount: logins } = await Events.find({ query: { kind: 'login' }, limit: 1 });
```

A model is built for its store's kind, `core`'s when it has no `store`, so a `source` must be a
connection of the same kind: a MongoDB connection given to a SQL model throws
`context.db is not a function`.

For what the filters can't say, such as joins, extra columns or grouping, give the model a
`pipeline` (see Pipelines). In a multi-tenant app, `await utils.useTenant(tenant)` is the tenant's connection
(see Multi-tenancy).

## Migrations

A migration is a file that changes a database: it creates a table, adds an index, or rewrites
records. appbee records in each database which ones ran there, so each runs once.

Put them in `migrations/`, in a folder named like the connection in `config/store.ts`:

```
migrations/
  core/
    20261226120000_create_users.ts
    20261227090000_add_users_phone.ts
```

A file's name starts with a number, and the lowest runs first. A date and time keeps two people from
picking the same one.

On SQL, `up` and `down` receive a [knex](https://knexjs.org/guide/schema-builder.html) instance:

```ts
// migrations/core/20261226120000_create_users.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	up: (db) =>
		db.schema.createTable('users', (table) => {
			table.increments('id');
			table.string('email').notNullable().unique();
		}),
	down: (db) => db.schema.dropTable('users')
});
```

```ts
// migrations/core/20261227090000_add_users_phone.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	up: (db) =>
		db.schema.alterTable('users', (table) => {
			table.string('phone');
		}),
	down: (db) =>
		db.schema.alterTable('users', (table) => {
			table.dropColumn('phone');
		})
});
```

The `Knex` type comes from the `knex` package. appbee installs it for itself, and pnpm keeps that copy out
of your code's reach, so add it for the types:

```sh
pnpm add -D knex@^3
```

On MongoDB they receive the driver's `Db`:

```ts
// migrations/core/20261226120000_index_users.ts
import { defineMigration } from 'appbee';
import type { Db } from 'mongodb';

export default defineMigration<Db>({
	up: (db) => db.collection('users').createIndex({ email: 1 }, { unique: true, name: 'email' }),
	down: (db) => db.collection('users').dropIndex('email')
});
```

Return the work, as above, or make the function `async` and `await` it. A function that does neither
is refused, because its work might never run.

### Running them

appbee comes with a command for it. Run it in your app's folder, the one with `config/`:

```sh
npx appbee migrate                      # run what is pending
npx appbee migrate status               # list what is pending
npx appbee migrate down --store core    # revert the last run
```

This is a session on PostgreSQL with the two files above in `migrations/core`:

![A terminal session. Status lists create_users and add_users_phone as pending. The command runs both, and the users table then has id, email and phone. A second run does nothing. down reverts both, and the users table is gone.](diagrams/migrate-session.svg)

`down` reverted both files because one `up` ran both. Had they run on different days, it
would have reverted only the newer one.

Migrate once per deploy, before the new version starts (see In a deploy). `serve` and `work` never
migrate on their own.

Once a migration has run anywhere that matters, don't edit, rename or delete it: write a new one.
The command stops when an applied migration's file is gone.

### The migrate command

```
npx appbee migrate [action] [options]
```

| Action   | What it does                                                    |
| -------- | --------------------------------------------------------------- |
| `up`     | Runs what is pending. The default, so you can leave it out      |
| `down`   | Reverts what the last `up` ran on that database, newest first   |
| `status` | Lists what is pending, and changes nothing in your data         |
| `unlock` | Removes the lock a killed run left (see When a migration fails) |

| Option            | Meaning                                                                  |
| ----------------- | ------------------------------------------------------------------------ |
| `--store <name>`  | Only this connection in `config/store.ts`, from the folder with its name |
| `--tenant <name>` | Only this tenant, or `'*'` for every tenant, from `migrations/tenant`    |
| `--dir <folder>`  | The app's folder, when it isn't the current one                          |
| `--env <file>`    | Reads environment variables from this file first; those already set win  |
| `--help`          | Shows the actions and options                                            |

Give `--store` or `--tenant`, not both. Without either, `up` and `status` take every database. `down` and
`unlock` refuse to, so nobody reverts every database by accident.

**One database.** Handy while you write a migration: run it, revert it, change it and run it again.

```console
$ npx appbee migrate --store core
core: ran 20261227090000_add_users_phone; pending none
$ npx appbee migrate down --store core
core: reverted 20261227090000_add_users_phone; pending 20261227090000_add_users_phone
```

**Settings from a file.** When `config/store.ts` reads `process.env`, name the file that holds the values:

```sh
npx appbee migrate --env .env
npx appbee migrate status --env .env.staging
```

**An app in another folder**, such as `src/` in development or your build output in production:

```sh
npx appbee migrate --dir src
npx appbee migrate --dir dist
```

**TypeScript or JavaScript.** With `NODE_ENV` unset, the command reads the `.ts` files of a folder whose
config is only in `.ts`, as if `NODE_ENV` were `development`. Otherwise it follows `NODE_ENV`, like `serve`:
`.ts` for `development`, and `.js` for anything else. Node.js 22.18 or later runs `.ts` files itself, unless
they import each other as `.js`. If your app runs with a loader such as tsx, use it here too:

```sh
NODE_OPTIONS='--import tsx' npx appbee migrate
```

**Short names.** Put the options you always use in `package.json`:

```json
{
	"scripts": {
		"db": "appbee migrate --env .env"
	}
}
```

```sh
npm run db                          # up
npm run db -- status
npm run db -- down --store core     # your own options go after --
```

**Exit codes.** It exits with 0 when everything succeeded, and with 1 when a migration failed or the command
was wrong. `status` exits with 0 even when something is pending.

**Logs.** It prints one line per database and leaves out appbee's log. To see the log as well, set its level:
`APPBEE_LOG_LEVEL=info npx appbee migrate`.

When it refuses to run, the message says why:

| Message                                                            | What to do                                                                                    |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `there is no config/store in ...`                                  | Run it in the app's folder, or name that with `--dir`                                         |
| `NODE_ENV is 'production', which needs ...`                        | Build first and give `--dir dist`, or unset `NODE_ENV`                                        |
| `Cannot find module ...`                                           | Use your TypeScript loader through `NODE_OPTIONS`, as above                                   |
| `there is no migrations folder in ...`                             | Create `migrations/`, or make your build include it                                           |
| `migrations/... matches no ... connection`                         | Name the folder like a connection in `config/store.ts`                                        |
| `migrations/tenant is ignored`                                     | Set `useMultiTenant: true` in `config/application.ts`, or move the files to `migrations/core` |
| `'down' needs a store, tenant or connection`                       | Add `--store` or `--tenant`                                                                   |
| `'acme' is a tenant`, or `... no SQL or MongoDB connection 'acme'` | Use `--tenant acme` instead of `--store acme`                                                 |
| `another process is migrating this database`                       | Wait for it. If it was killed, run `unlock`                                                   |
| `... ran on this database, but the file is gone`                   | Put the file back                                                                             |
| `... can't be reverted: there is no down()`                        | Write a new migration that undoes it                                                          |
| `up() must return its work, ...`                                   | Return the knex or MongoDB call, or `await` it in an `async` function                         |

### Examples on SQL

**A table that belongs to another**, with a foreign key and an index:

```ts
// migrations/core/20261228090000_create_posts.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	up: (db) =>
		db.schema.createTable('posts', (table) => {
			table.increments('id');
			table.integer('userId').unsigned().notNullable();
			table.string('title').notNullable();
			table.text('body');
			table.timestamp('createdAt').notNullable().defaultTo(db.fn.now());
			table.foreign('userId').references('users.id').onDelete('CASCADE');
			table.index(['userId', 'createdAt']);
		}),
	down: (db) => db.schema.dropTable('posts')
});
```

**A required column on a table that has records.** Add it empty, fill it, then make it required:

```ts
// migrations/core/20261229090000_add_users_name.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	async up(db) {
		await db.schema.alterTable('users', (table) => {
			table.string('name');
		});
		await db('users').update({ name: db.ref('email') });
		await db.schema.alterTable('users', (table) => {
			table.dropNullable('name');
		});
	},
	down: (db) =>
		db.schema.alterTable('users', (table) => {
			table.dropColumn('name');
		})
});
```

**Records the app needs**, such as its plans:

```ts
// migrations/core/20261230090000_create_plans.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	async up(db) {
		await db.schema.createTable('plans', (table) => {
			table.string('code').primary();
			table.integer('price').notNullable();
		});
		await db('plans').insert([
			{ code: 'free', price: 0 },
			{ code: 'pro', price: 2000 }
		]);
	},
	down: (db) => db.schema.dropTable('plans')
});
```

**A column with a new name.** The old version of the app still uses the old name while you deploy, so
do it in two releases. The first adds the new column and copies the values, and its code writes both:

```ts
// migrations/core/20261231090000_add_posts_headline.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	async up(db) {
		await db.schema.alterTable('posts', (table) => {
			table.string('headline');
		});
		await db('posts').update({ headline: db.ref('title') });
	},
	down: (db) =>
		db.schema.alterTable('posts', (table) => {
			table.dropColumn('headline');
		})
});
```

The next one drops the old column, once nothing uses it. It copies again, for records the old version
wrote during the first deploy. The values it drops can't be brought back, so it has no `down`, and
`migrate` refuses to revert it:

```ts
// migrations/core/20270115090000_drop_posts_title.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	async up(db) {
		await db('posts')
			.whereNull('headline')
			.update({ headline: db.ref('title') });
		await db.schema.alterTable('posts', (table) => {
			table.dropColumn('title');
		});
	}
});
```

**Tables that exist already**, when you start using migrations on a live app. Create only what isn't
there, so the same file works on the live database and on a new one:

```ts
// migrations/core/20261225090000_create_orders.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	async up(db) {
		if (await db.schema.hasTable('orders')) return;
		await db.schema.createTable('orders', (table) => {
			table.increments('id');
			table.integer('total').notNullable();
		});
	}
});
```

It has no `down`, so nobody drops the live table by reverting it.

### Examples on MongoDB

A migration that fails half way runs again from its start, so write each one so that it can. The
filters below skip the documents already done.

**A field every document should have:**

```ts
// migrations/core/20261227090000_add_users_active.ts
import { defineMigration } from 'appbee';
import type { Db } from 'mongodb';

export default defineMigration<Db>({
	up: (db) =>
		db.collection('users').updateMany({ active: { $exists: false } }, { $set: { active: true } }),
	down: (db) => db.collection('users').updateMany({}, { $unset: { active: '' } })
});
```

**A field with a new name.** As on SQL, code that still uses the old name breaks, so rename a field
only when no running version needs it:

```ts
// migrations/core/20261228090000_rename_users_tel.ts
import { defineMigration } from 'appbee';
import type { Db } from 'mongodb';

export default defineMigration<Db>({
	up: (db) =>
		db.collection('users').updateMany({ tel: { $exists: true } }, { $rename: { tel: 'phone' } }),
	down: (db) =>
		db.collection('users').updateMany({ phone: { $exists: true } }, { $rename: { phone: 'tel' } })
});
```

**A value worked out from others.** An update with a pipeline does it in the database:

```ts
// migrations/core/20261229090000_add_users_full_name.ts
import { defineMigration } from 'appbee';
import type { Db } from 'mongodb';

export default defineMigration<Db>({
	up: (db) =>
		db
			.collection('users')
			.updateMany({ fullName: { $exists: false } }, [
				{ $set: { fullName: { $concat: ['$firstName', ' ', '$lastName'] } } }
			]),
	down: (db) => db.collection('users').updateMany({}, { $unset: { fullName: '' } })
});
```

**A value only your code can work out.** Read with a cursor and write in groups, so a large collection
doesn't fill the memory:

```ts
// migrations/core/20261230090000_add_posts_slug.ts
import { defineMigration } from 'appbee';
import type { AnyBulkWriteOperation, Db } from 'mongodb';

const slug = (title: string) =>
	title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

export default defineMigration<Db>({
	async up(db) {
		const posts = db.collection('posts');
		let writes: AnyBulkWriteOperation[] = [];
		for await (const { _id, title } of posts.find({ slug: { $exists: false } })) {
			writes.push({ updateOne: { filter: { _id }, update: { $set: { slug: slug(title) } } } });
			if (writes.length === 1000) {
				await posts.bulkWrite(writes);
				writes = [];
			}
		}
		if (writes.length) await posts.bulkWrite(writes);
	},
	down: (db) => db.collection('posts').updateMany({}, { $unset: { slug: '' } })
});
```

Here are the five MongoDB migrations on this page, run on a small database. `tel` becomes `phone`, and
`active`, `fullName` and `slug` are filled in:

![A terminal session. The users have email, tel, firstName and lastName, and the posts have a title. After the command runs five migrations, the users have active, phone and fullName as well, tel is gone, and each post has a slug.](diagrams/migrate-mongodb.svg)

### When a migration fails

The command prints each database that failed and its error, and exits with 1, so a deploy can stop. Here
someone had already added the `phone` column by hand. The failed migration stays pending, and runs once
the cause is gone:

![A terminal session. The migration fails because the column phone already exists, and the exit code is 1. Status shows add_users_phone still pending. After the column is dropped by hand, it runs.](diagrams/migrate-failure.svg)

Fix the cause and run the command again.

What a failed run leaves behind depends on the database:

| Database                       | After a failure                                                        |
| ------------------------------ | ---------------------------------------------------------------------- |
| PostgreSQL, SQLite, SQL Server | The whole run on that database is undone                               |
| MySQL, Oracle                  | Migrations before the failed one stay; the failed one may be half done |
| MongoDB                        | The same: migrations don't run in a transaction                        |

On MySQL, Oracle and MongoDB, make one change per migration, so there is little to be half done.

Some statements can't run in a transaction, such as PostgreSQL's `create index concurrently`. Turn it
off for that migration:

```ts
export default defineMigration<Knex>({
	transaction: false,
	up: (db) => db.raw('create index concurrently users_email on users (email)'),
	down: (db) => db.raw('drop index concurrently users_email')
});
```

A run with such a migration pending isn't undone as a whole: the others get a transaction each.

A lock keeps two runs off the same database. If a run is killed, the lock can stay, and the next one
says that another process is migrating. When you are sure none is, remove it:

```sh
npx appbee migrate unlock --store core
```

The history is in `appbee_migrations` and the lock in `appbee_migrations_lock`, a table or a
collection each. Leave both to appbee.

### Migrating tenants

In a multi-tenant app, `migrations/tenant` holds the migrations every tenant gets, and
`migrations/core` those of the shared data:

```
migrations/
  core/     20261226120000_create_tenants.ts
  tenant/   20261226120500_create_posts.ts
```

Here is the first of each, for the `Tenants` model in Adding tenants without a restart:

```ts
// migrations/core/20261226120000_create_tenants.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	up: (db) =>
		db.schema.createTable('tenants', (table) => {
			table.increments('id');
			table.string('name').notNullable().unique();
			table.boolean('active').notNullable();
			table.string('database').notNullable();
			table.string('paymentsKey').notNullable();
		}),
	down: (db) => db.schema.dropTable('tenants')
});
```

```ts
// migrations/tenant/20261226120500_create_posts.ts
import { defineMigration } from 'appbee';
import type { Knex } from 'knex';

export default defineMigration<Knex>({
	up: (db) =>
		db.schema.createTable('posts', (table) => {
			table.increments('id');
			table.string('title').notNullable();
		}),
	down: (db) => db.schema.dropTable('posts')
});
```

`npx appbee migrate` migrates the connections first, `core` before the others, then every
tenant: those in `config/store.ts`, and those that `list` in `config/tenants.ts` gives. It asks
`resolve` for each one's connection.

To try a migration on one tenant first, name it, then run the rest:

```sh
npx appbee migrate --tenant acme        # one tenant
npx appbee migrate                      # core, then every tenant
npx appbee migrate down --tenant '*'    # revert every tenant's last run
```

This session has the tenants `acme` and `globex` registered, and a second migration in
`migrations/tenant`:

![A terminal session. add_posts_likes is pending for acme and globex. It runs for acme alone, then a full run applies it to globex, whose posts table now has likes. down with a star reverts it for both.](diagrams/migrate-tenants.svg)

- A connection in `config/store.ts` with a folder of its own is not a tenant. Every other one is taken
  for a tenant, so if yours has a connection that is neither, give it a folder with a migration that
  does nothing: `up: async () => {}`. An empty folder won't do, since builds and Git leave it out.
- If a connection fails, the run stops there. If a tenant fails, the others are still migrated, and the
  command prints which failed and exits with 1.
- Without `useMultiTenant: true` in `config/application.ts`, `migrations/tenant` is not run, with a warning
  in the log (the command shows it with `APPBEE_LOG_LEVEL=warn`). It is an error when it is the only folder.
- A tenant that `list` leaves out, such as a suspended one, is not migrated. Before you activate it
  again, migrate it by its connection (see Migrating by connection).

The new version of your app must work with a tenant's database as soon as it starts, so migrate the
tenants before you start it, and add columns before the code that needs them.

For a new tenant, see Adding tenants without a restart.

### Migrating by connection

The command finds a tenant's connection in `config/store.ts` or with `resolve`. When neither gives it yet,
as for a tenant that isn't registered or is suspended, call `migrate` from code with the connection. It
runs `migrations/tenant` there, and doesn't look the tenant up.

In an app without `useMultiTenant: true` there are no tenants, so a connection gets `migrations/core`
instead: handy for a copy of the app's database, such as one for tests.

The examples share this helper:

```ts
// lib/connections.ts
export const pg = (database: string) =>
	({
		type: 'pg',
		host: process.env.DB_HOST,
		user: 'shop',
		password: process.env.DB_PASSWORD,
		database
	}) as const;
```

**A script for any tenant's database**, next to `index.ts`:

```ts
// migrate-tenant.ts
import { migrate, type MigrateOptions } from 'appbee';
import { pg } from './lib/connections.js';

const [database, action] = process.argv.slice(2);
if (!database) throw new Error('Usage: migrate-tenant <database> [up|down|status|unlock]');

const [result] = await migrate(import.meta.dirname, {
	action: action as MigrateOptions['action'], // none given: 'up'
	connection: pg(database)
});
console.log(result);
// { store: 'shop_initech', ran: ['20261226120500_create_posts'], applied: ['20261226120500_create_posts'], pending: [] }
```

```sh
NODE_ENV=development npx tsx migrate-tenant.ts shop_initech
NODE_ENV=development npx tsx migrate-tenant.ts shop_initech status
node dist/migrate-tenant.js shop_initech                             # compiled
```

**A new tenant.** Create its database, migrate it, and register the tenant last, so that no request
reaches a database that isn't ready. The job in Adding tenants without a restart does all three.

**A suspended tenant.** Bring its database up to date before you activate it:

```ts
// jobs/reactivate-tenant.ts
import { migrate, utils, workerState, type Job } from 'appbee';
import { pg } from '../lib/connections.js';

type Suspended = { name: string; database: string };

export const reactivateTenant: Job<Suspended> = async ({ name, database }) => {
	const { env, model } = workerState();
	await migrate(env.BASE_DIR, { connection: pg(database) }); // throws when it fails

	const { error } = await model.Tenants({}).update({ query: { name }, data: { active: true } });
	if (error) throw new Error(error);
	await utils.refreshTenant(name);
};

declare global {
	interface Jobs {
		reactivateTenant: Job<Suspended>;
	}
}
```

**On MongoDB**, only the connection differs:

```ts
await migrate(import.meta.dirname, {
	connection: { type: 'mongodb', connectionString: process.env.MONGO_URL, database: 'shop_initech' }
});
```

- The first argument is the folder that holds `migrations/`. In the worker that is `env.BASE_DIR`; from a
  file in a subfolder, `import.meta.dirname` is the wrong one.
- From code, `.ts` migrations are read only when `NODE_ENV` is `development`, and `.js` ones otherwise.
- Don't give `store` or `tenant` together with `connection`.

### In a deploy

In production, `--dir` names your build output, and the command reads the compiled `.js` files there.
Make sure your build includes `migrations/`. In `package.json`, with a build that writes to `dist/`:

```json
{
	"scripts": {
		"migrate": "appbee migrate --dir dist",
		"start": "node dist/index.js"
	}
}
```

```sh
npm run build
npm run migrate && npm start   # doesn't start when a migration fails
```

With several servers, run `npm run migrate` once, as a step of its own, and then start them all. The old
version keeps running meanwhile, so each migration must suit both versions: add first, and remove in a
later release, as with the renamed column above.

### From code

`migrate(base, options)` does the same from your own code, such as a job or a test. It opens and closes
its own connections, so it also works inside a running server or worker:

```ts
import { migrate, MigrationError } from 'appbee';

try {
	const results = await migrate(import.meta.dirname, { action: 'up', store: 'core' });
	// [{ store: 'core', ran: ['20261227090000_add_users_phone'], applied: [...], pending: [] }]
} catch (error) {
	if (!(error instanceof MigrationError)) throw error; // a wrong option, or a missing file
	error.failures; // [{ store, error, cause }], the databases that failed
	error.results; // the databases that succeeded
}
```

| Option       | Meaning                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `action`     | `'up'` (the default), `'down'`, `'status'` or `'unlock'`                                                                 |
| `store`      | Only this connection in `config/store.ts`                                                                                |
| `tenant`     | Only this tenant, or `'*'` for every tenant                                                                              |
| `connection` | Only the database with these settings, from `migrations/tenant` in a multi-tenant app and `migrations/core` in any other |

Give at most one of `store`, `tenant` and `connection`. Here `NODE_ENV` decides which files are read, as
it does for `serve`: `.ts` when it is `development`, otherwise `.js`.

### In tests

`migrate` closes what it opened, so a test can migrate an empty database and then start the app on it.
Set `NODE_ENV` to `development` for the run, so appbee loads the `.ts` files:

```ts
// posts.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest';
import { close, migrate, serve } from 'appbee';

let app: Awaited<ReturnType<typeof serve>>;

beforeAll(async () => {
	await migrate(import.meta.dirname);
	app = await serve(import.meta.dirname, { port: 0 });
});
afterAll(() => close(app));

it('has nothing left to migrate', async () => {
	const [core] = await migrate(import.meta.dirname, { action: 'status', store: 'core' });
	expect(core.pending).toEqual([]);
});
```

Point `config/store.ts` at a database for tests only, with an environment variable for its name.

### What is tested

appbee runs its migration tests on real databases. Running, reverting, failing and locking are tested on
SQLite, PostgreSQL, MySQL and MongoDB. Two more tests, for simultaneous runs and `transaction: false`,
run on PostgreSQL only:

![The test run: 30 tests of migrations pass on SQLite, PostgreSQL, MySQL and MongoDB.](diagrams/migrate-tests.svg)

Migrating an app with tenants is tested on SQLite, PostgreSQL and MongoDB:

![The test run: 42 tests of migrating an app with tenants pass on SQLite, PostgreSQL and MongoDB.](diagrams/migrate-tests-tenants.svg)

SQL Server and Oracle go through the same knex code, but are not tested.

## Routes

Each `modules/<module>/controller.ts` declares its routes with `Route(module, mountPoint)`. The
module name finds the model (`modules/users/model.ts` for `'Users'`) and the mount point prefixes
every path.

A request passes these steps in order, over HTTP and Socket.IO alike. Any of them can answer and end
it there:

![The path of a request: token, connection, middlewares, policies, guards and validation, model, answer.](diagrams/request.svg)

### Default handlers

Declare a route without functions and appbee handles it with the module's model: requests are
validated against the model's schema and model changes are broadcast to sockets.

```ts
// modules/users/controller.ts
import { Route } from 'appbee';

const { get, post, put, patch, destroy } = Route('Users', '/users');

get('/:id?'); // GET /users?status=active&limit=20, GET /users/7: guarded, paged find
post('/'); // POST /users { "data": { ... } }: validated create, answers 201
put('/:id'); // PUT /users/7 { "data": { ... } }: update by key
patch('/:id'); // PATCH /users/7 { "data": { ... } }
destroy('/:id'); // DELETE /users/7: answers with the deleted record
```

- **POST** bodies carry the record in `data`; **PUT** and **PATCH** take `data` and an optional
  `query` filter. GET and DELETE filter with the query string.
- **GET** also reads `limit`, `offset`, `search`, `orderBy`, `orderDirection` and `includes` from
  the query string: `/users?search=ann&orderBy=name&orderDirection=desc&includes=name,email`.
- A path can be relative to the mount point or include it: `get('/:id?')` and
  `get('/users/:id?')` declare the same route.

### Guards before a default handler

On `get`, `put`, `patch` and `destroy`, the functions you pass run before the default handler.
Call `next?.()` to continue to it, or answer to stop:

```ts
import { Route, StatusCodes } from 'appbee';

const { put } = Route('Users', '/users');

put('/:id', (req, res, next) => {
	if (`${req.currentUser?.id}` !== req.context.params.id) {
		return res.status(StatusCodes.FORBIDDEN).json({ error: 'You can only edit your own account.' });
	}
	next?.(); // continue to the default update
});
```

`req.currentUser` holds the claims of a valid `Authorization: Bearer <token>`, and `req.context`
holds the request's `params`, `query`, `data` and paging options.

### Adding fields before a default create

`post` is different: functions you pass replace the default create. To keep the default create and
add fields to the new record, pass a pre-create routine. It returns the fields to add:

```ts
import { Route, definePreCreate } from 'appbee';

const { post } = Route('Posts', '/posts');

post(
	'/',
	definePreCreate((req) => ({ authorId: req.currentUser?.id, createdAt: new Date() }))
);
```

A single function with one parameter is also read as a pre-create routine:
`post('/', (req) => ({ authorId: req.currentUser?.id }))`.

### Your own handlers

Any route can answer by itself. Use a model through `appState().model`, and answer errors as
`{ error }` with a real status code:

```ts
import { Route, StatusCodes, appState } from 'appbee';

const { get, post } = Route('Users', '/users');

// Declare fixed paths before parameterised ones: '/:id?' would match '/me' too.
get('/me', async (req, res) => {
	if (!req.currentUser) {
		return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Please sign in.' });
	}
	const { model } = appState();
	const Users = model.Users(req);
	const { data, error, status } = await Users.find({ query: { id: req.currentUser.id } });
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.OK).json({ data });
});

get('/:id?');

post('/:id/avatar', async (req, res) => {
	const [file] = req.files ?? []; // multipart uploads
	if (!file) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: 'Attach an image.' });
	}
	const { env } = appState();
	const { error } = await file.renameTo(env.UPLOAD_DIR, `${req.context.params.id}${file.ext}`);
	if (error) {
		return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.CREATED).json({ data: { avatar: `${req.context.params.id}${file.ext}` } });
});
```

Errors thrown or rejected in a handler are answered with a 500 instead of hanging the request.
`head` and `options` have no default handler: declare them with your own.

### Uploaded files

A `multipart/form-data` request puts its files in `req.files` and its other fields, as strings, in
`req.context.data`. Each file is a `MultiPartFile`, already saved in the system's temporary folder:

| Property              | Value                                                                      |
| --------------------- | -------------------------------------------------------------------------- |
| `fieldname`           | The form field it came in                                                  |
| `filename`, `ext`     | The name on the user's computer, and its extension with the dot            |
| `mimetype`            | The type the browser claims; anyone can fake it                            |
| `encoding`            | The transfer encoding, usually `7bit`                                      |
| `path`                | Where the temporary file is                                                |
| `renameTo(dir, name)` | Moves it to stay, and resolves to `{ data: { src, text } }` or `{ error }` |

```ts
// modules/documents/controller.ts
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Route, StatusCodes, appState, type MultiPartFile, type PostContext } from 'appbee';

const { post } = Route('Documents', '/documents');

const ALLOWED = ['.pdf', '.docx'];
const isAllowed = ({ ext }: MultiPartFile) => ALLOWED.includes(ext.toLowerCase());

post('/', async (req, res) => {
	const files = req.files ?? [];
	if (!files.length || !files.every(isAllowed)) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: 'Attach PDF or Word files.' });
	}
	const { folder } = (req.context as PostContext<{ folder: string }>).data;
	const { env } = appState();
	const saved: string[] = [];
	for (const file of files) {
		const name = `${randomUUID()}${file.ext.toLowerCase()}`;
		const { error } = await file.renameTo(join(env.UPLOAD_DIR, 'documents'), name);
		if (error) return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
		saved.push(`documents/${name}`);
	}
	res.status(StatusCodes.CREATED).json({ data: { folder, saved } });
});
```

```ts
// in the browser
const form = new FormData();
form.append('folder', 'contracts');
for (const file of input.files) form.append('documents', file);
await fetch('/documents', { method: 'POST', body: form }); // no content-type: the browser sets it
// 201 { data: { folder: 'contracts', saved: ['documents/0b6f….pdf'] } }
```

- A file you don't move is deleted once the request is answered, so move it before you queue a job that
  reads it.
- `renameTo` creates the folder, and replaces a file with the same name. The name can't hold a folder:
  `'a/b.pdf'` gives `{ error }`. Make the name yourself, as above, rather than use `filename`.
- Files over `uploadLimits` in `config/application.ts` answer 413
  `{ error: 'Upload exceeds the allowed size or count.' }`: by default 10 MiB a file and 10 files.
- Files under `view.staticDir` are public. Set `uploadDir` with that in mind.

### Checking a webhook's signature

A payment provider or other service signs the webhooks it sends, usually with an HMAC over the exact
bytes of the body. `req.body` is already parsed, and `JSON.stringify(req.body)` may differ from what was
sent in its spacing, escapes or numbers, so check the signature against `req.rawBody`, a `Buffer` with
the body as it arrived:

```ts
// modules/webhooks/controller.ts
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Route, StatusCodes, appState } from 'appbee';

const { post } = Route('Webhooks', '/webhooks');

const isSigned = (rawBody?: Buffer, signature?: string) => {
	if (!rawBody || !signature) return false;
	const expected = createHmac('sha256', process.env.WEBHOOK_SECRET!).update(rawBody).digest();
	const given = Buffer.from(signature, 'hex');
	// timingSafeEqual throws when the lengths differ.
	return given.length === expected.length && timingSafeEqual(given, expected);
};

post('/orders', async (req, res) => {
	if (!isSigned(req.rawBody, req.headers['x-signature'])) {
		return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Wrong signature.' });
	}
	// Only now is the body worth reading.
	const { useQueue } = appState();
	await useQueue!('orders').addJob(req.body);
	res.status(StatusCodes.OK).json({ data: { received: true } });
});
```

The sender has no token, so open the route in `config/policy.ts`, and let the signature decide:

```ts
import { definePolicy } from 'appbee';

export default definePolicy({
	'*': 'isSignedIn',
	post: { '/webhooks/orders': true }
});
```

The header's name, the hash and what is signed differ between services: some sign a timestamp and the
body together. Follow the sender's documentation, and expect the same event more than once.

- It is set for JSON, form and any other body up to `bodyLimit`, and is an empty `Buffer` when the body
  is empty.
- It is `undefined` for `multipart/form-data`, for GET, HEAD and DELETE, and for requests over Socket.IO,
  so treat a missing one as unsigned, as above.
- Schema validation changes `req.context`, never `req.rawBody`.

### Validating a request with `use.schema`

`use.schema(schema)` is a middleware that validates `req.context` against a valibot object schema,
for routes whose input isn't a model's record: a contact form, a search, extra rules on an update.
It answers 400 with every problem, or replaces `req.context` with the schema's output and continues:

```ts
// modules/contact/controller.ts
import { Route, StatusCodes, use, v, type PostContext } from 'appbee';

const { post } = Route('Contact', '/contact');

const contactSchema = v.object({
	data: v.object({
		email: v.pipe(v.string(), v.email()),
		message: v.pipe(v.string(), v.minLength(10))
	})
});

post('/', use.schema(contactSchema), async (req, res) => {
	const { email, message } = (req.context as PostContext<{ email: string; message: string }>).data;
	// ...send the message
	res.status(StatusCodes.ACCEPTED).json({ data: { email } });
});
```

```
POST /contact  { "data": { "email": "ann@example.com", "message": "Hello there, team" } }
  202 { data: { email: 'ann@example.com' } }
POST /contact  { "data": { "email": "nope", "message": "short" } }
  400 { error: 'data.email: Invalid email: Received "nope"; data.message: Invalid length: Expected >=10 but received 5' }
POST /contact  {}
  400 { error: 'data: Invalid key: Expected "data" but received undefined' }
```

The schema describes the whole context, not just the body: `data` and the body's other fields,
`params` for route parameters, and `query` for a GET or DELETE query string. Query values and route
parameters arrive as strings, so convert them in the schema:

```ts
const { get } = Route('Search', '/search');

const searchSchema = v.object({
	query: v.object({
		q: v.pipe(v.string(), v.minLength(2)),
		page: v.optional(v.pipe(v.string(), v.toNumber(), v.integer()), '1')
	})
});

get('/', use.schema(searchSchema), async (req, res) => {
	const { q, page } = (req.context as unknown as v.InferOutput<typeof searchSchema>).query;
	// GET /search?q=ab&page=3 gives { q: 'ab', page: 3 }; without page, page is 1
	res.status(StatusCodes.OK).json({ data: { q, page } });
});
```

**Everything the schema doesn't declare is removed** from `req.context`, at every level: extra
fields in `data`, the body's other fields, `params`, `query`, and GET's `limit`, `offset` and the
other paging options. Only the token's tenant is kept. So declare what later functions read:

```ts
// POST /contact/:topic: declare params, or req.context.params is gone in the handler
const topicSchema = v.object({
	params: v.object({ topic: v.picklist(['sales', 'support']) }),
	data: v.object({ email: v.pipe(v.string(), v.email()) })
});
post('/:topic', use.schema(topicSchema), async (req, res) => {
	/* ... */
});
```

Before a default `put`, `patch` or `destroy` handler, `use.schema` adds rules on top of the model's
schema, which has already run. The default handler finds the record through `params` and `query`,
so pass them through with `v.any()`:

```ts
// modules/notes/controller.ts: titles of at least 3 characters on update
const { put, destroy } = Route('Notes', '/notes');

const keep = { params: v.any(), query: v.optional(v.any()) };

put(
	'/:id',
	use.schema(v.object({ ...keep, data: v.object({ title: v.pipe(v.string(), v.minLength(3)) }) }))
);
```

Without `params`, the update answers 400
`Updates and deletes need at least one equality condition (for example id=3).`

### The model's own schemas with `useSchema`

`useSchema(schema)` gives the schemas the default handlers validate with, built from a model's
schema, so your own routes and jobs can check input the same way:

- `createSchema`: `{ data }`, where `data` is the record with `id` optional.
- `readSchema`: `{ query, params, limit, offset, orderBy, orderDirection, search, includes }`,
  where `query` is any part of the record.
- `updateSchema`: `{ data, query, params }`, where `data` and `query` are any part of the record
  (`query` may be `{}`), and `params` or `query` must have a value: otherwise
  `Either params or query is required`.
- `deleteSchema`: `{ query, params }`, with the same rule.

Each strips fields the model doesn't declare. Export the schema from the model file to reuse it:

```ts
// modules/posts/model.ts
import { defineModel, v } from 'appbee';

export const schema = v.object({
	id: v.number(),
	title: v.pipe(v.string(), v.minLength(3)),
	status: v.optional(v.string())
});

export default defineModel<typeof schema>({ schema, insertKey: 'id', uniqueKeys: ['id'] });
```

A route that creates records on another path can then validate with the model's create rules:

```ts
// modules/posts/controller.ts
import { Route, StatusCodes, appState, use, useSchema, type PostContext } from 'appbee';
import { schema } from './model.js';

const { post } = Route('Posts', '/posts');
const { createSchema } = useSchema(schema);

// POST /posts/drafts { "data": { "title": "Hello" } }: same rules as POST /posts
//   201 { data: { id: 1, title: 'Hello', status: 'draft' } }
// POST /posts/drafts { "data": { "title": "Hi" } }
//   400 { error: 'data.title: Invalid length: Expected >=3 but received 2' }
post('/drafts', use.schema(createSchema), async (req, res) => {
	const { data } = req.context as PostContext<{ title: string }>;
	const { model } = appState();
	const Posts = model.Posts(req);
	const result = await Posts.create({ data: { ...data, status: 'draft' } });
	if (result.error) return res.status(result.status ?? 500).json({ error: result.error });
	res.status(StatusCodes.CREATED).json({ data: result.data });
});
```

Outside a request, parse with valibot directly:

```ts
// jobs/import-posts.ts
import { useSchema, v, workerState, type Job } from 'appbee';
import { schema } from '../modules/posts/model.js';

const { createSchema } = useSchema(schema);

export const importPosts: Job<unknown[]> = async (rows) => {
	const { model } = workerState();
	const Posts = model.Posts({});
	for (const row of rows) {
		const parsed = v.safeParse(createSchema, { data: row });
		if (parsed.success) await Posts.create({ data: parsed.output.data });
	}
};

declare global {
	interface Jobs {
		importPosts: Job<unknown[]>;
	}
}
```

`sanitizeRead` and `sanitizeParams` are the middlewares that turn query and route values into the
schema's types (an id string into a number when the schema converts it, a hex string into an
`ObjectId`) before a default handler runs. You rarely need them yourself.

### Another module's model

The third argument serves a module from another module's model:

```ts
// modules/admins/controller.ts: /admins, backed by the Users model
import { Route } from 'appbee';

const { get, put } = Route('Admins', '/admins', 'Users');

get('/:id?');
put('/:id');
```

### Over Socket.IO

Every route also answers on the socket, through the same middlewares and policies. Send the method
as the event name, the `path` (with any query string), and for `post`, `put` and `patch` the
request `body`, the same as over HTTP: `{ data: record }`. The reply has `status` and `data` or
`error`:

```ts
// in the browser, with socket.io-client
const socket = io('https://api.example.com', { auth: { token } });

socket.emit('get', { path: '/users?limit=10' }, ({ status, data, error }) => {});
socket.emit('post', { path: '/users', body: { data: { name: 'Ann' } } }, (reply) => {});
socket.on('comets', (change) => {}); // model changes the server broadcasts
```

The changes the server broadcasts are described under [Realtime](#realtime).

## Realtime

Clients connect with Socket.IO and pass their token as `auth.token`. Writes they send over the
socket are broadcast as `comets` events, one per changed record, to every client in the room, the
sender included:

```ts
type Comet = {
	verb: 'create' | 'update' | 'destroy';
	room: string; // the model's name in lower case: 'posts', 'notes'
	data: Record<string, unknown>; // the record as the route answered it: excludes removed, pipeline fields added
};
```

![A client writes over the socket, its server saves the change and sends it to the sockets in the room, and through Redis to those on other servers.](diagrams/realtime.svg)

- Default `post`, `put`, `patch` and `destroy` routes broadcast when the request came over the
  socket. The same request over HTTP runs `postCreate`, `postUpdate` or `postDestroy` but
  broadcasts nothing.
- Only sockets that connected with a valid token receive changes, and in a multi-tenant app only
  those of the tenant whose request made the change (see [Multi-tenancy](#multi-tenancy)). A socket
  stops receiving when its token expires.
  `publicBroadcasts: true` in `config/application.ts` sends single-tenant changes to every socket.
- With several servers, set `config/bus.ts`: changes then reach sockets on every server.

### A SQL model

`Posts` is on a SQL store, so ids are numbers:

```ts
// in the browser, with socket.io-client
const socket = io('https://api.example.com', { auth: { token } });

socket.emit('post', { path: '/posts', body: { data: { title: 'Hello' } } }, ({ status, data }) => {
	// status 201, data { id: 12, title: 'Hello' }
});
socket.emit('put', { path: '/posts/12', body: { data: { title: 'Hello again' } } }, () => {});
socket.emit('delete', { path: '/posts/12' }, () => {});

// Every signed-in client, the sender included, then receives:
// { verb: 'create', room: 'posts', data: { id: 12, title: 'Hello' } }
// { verb: 'update', room: 'posts', data: { id: 12, title: 'Hello again' } }
// { verb: 'destroy', room: 'posts', data: { id: 12, title: 'Hello again' } }
```

### A MongoDB model

`Notes` is on a MongoDB store with `id: x.objectId()` and the author pipeline of
[Pipelines](#pipelines), so ids are strings and records carry `author`:

```ts
socket.emit(
	'post',
	{ path: '/notes', body: { data: { title: 'Hello', author_id: '6650c1f2a1b2c3d4e5f60718' } } },
	({ status, data }) => {
		// status 201, data { id: '6650c2...', title: 'Hello', author_id: '6650c1...', author: 'ann' }
	}
);

// { verb: 'create', room: 'notes', data: { id: '6650c2...', title: 'Hello', author_id: '6650c1...', author: 'ann' } }
```

One listener can keep both lists current, since each record's `id` is its key:

```ts
const lists: Record<string, Map<unknown, Record<string, unknown>>> = {
	posts: new Map(), // keyed by number
	notes: new Map() // keyed by string
};

socket.on('comets', ({ verb, room, data }) => {
	const list = lists[room];
	if (!list) return;
	if (verb === 'destroy') list.delete(data.id);
	else list.set(data.id, data);
});
```

### From your own handlers

Handlers of your own broadcast with the model's `publishCreate`, `publishUpdate` and
`publishDestroy`. Each runs the model's `post...` hook, then broadcasts if the request came over
the socket:

```ts
// modules/posts/controller.ts (SQL)
import { Route, StatusCodes, appState } from 'appbee';

const { post } = Route('Posts', '/posts');

post('/:id/publish', async (req, res) => {
	const { model } = appState();
	const Posts = model.Posts(req);
	const { data, error, status } = await Posts.update({
		query: { id: Number(req.context.params.id) },
		data: { published: true }
	});
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	Posts.publishUpdate(req.aware(), data);
	res.status(StatusCodes.OK).json({ data });
});
```

```ts
// modules/notes/controller.ts (MongoDB)
import { ObjectId } from 'mongodb';
import { Route, StatusCodes, appState } from 'appbee';

const { post } = Route('Notes', '/notes');

post('/:id/archive', async (req, res) => {
	const { model } = appState();
	const Notes = model.Notes(req);
	const { data, error, status } = await Notes.update({
		// post handlers skip the schema, so the id is still a string here
		query: { id: new ObjectId(`${req.context.params.id}`) },
		data: { archived: true }
	});
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	Notes.publishUpdate(req.aware(), data);
	res.status(StatusCodes.OK).json({ data });
});
```

### From anywhere else

Outside a socket request (an HTTP handler, a plugin, a queue event, the worker), send the change
yourself with the bus: `useBus()` from `appState()` on the server or `workerState()` in the
worker. Name the room the sockets that may see it are in: `'authenticated'` for signed-in sockets,
`` `tenant:${tenant}` `` for a tenant's sockets in a multi-tenant app. Without a room it goes to
every socket, signed in or not.

```ts
const { useBus } = appState();
const bus = useBus();

bus.broadcast({ verb: 'update', room: 'posts', data: post }, 'authenticated');
bus.broadcast({ verb: 'update', room: 'notes', data: note }, 'authenticated');
```

From the worker, this needs `config/bus.ts` on the server too: the change travels through Redis to
the server's sockets. See [Jobs](#jobs) for an example.

## Multi-tenancy

With `useMultiTenant: true` in `config/application.ts`, each tenant has its own database. The `tenant`
claim of the request's token names the tenant, and there are two places to set tenants up:

|                       | `config/store.ts`                 | `config/tenants.ts`                                |
| --------------------- | --------------------------------- | -------------------------------------------------- |
| Suits                 | a few tenants that rarely change  | tenants that come and go while the app runs        |
| To add one            | add its connection and restart    | add its record; its next request works             |
| Its connection opens  | at start-up                       | on first use                                       |
| `config/store.ts` has | `core` and a key for every tenant | only `core`, and any other shared connections      |
| Its own settings      | its key in `config/security.ts`   | `security` from `resolve`, or its key in that file |

An app can use both. In either case:

- Every request, over HTTP or the socket, needs a token with a `tenant` claim. Without one it
  answers 401, and with a tenant that neither `config/store.ts` nor `config/tenants.ts` knows, 403.
  The tenant never comes from the body or query.
- That includes sign-in: a route that hands out tokens answers 401 too when the caller has none.
  When each tenant has its own hostname, let `identify` name the tenant, and sign-in and public
  routes work without a token (see Choosing the tenant from the hostname). Otherwise issue tokens
  from a service outside the multi-tenant app, such as a separate single-tenant appbee app, with the
  same `tokenSecret`.
- A tenant's own settings, such as its API keys, are read with
  `utils.useSecurity(req.context.tenant)` (see config/security.ts).
- Outside a request, `await utils.useTenant(tenant)` gives the tenant's connection (see Outside a
  request).

### Tenant stores

`core` decides whether models are SQL or MongoDB, so every tenant connection must be the same kind
as `core`. Keep data all tenants share in `core`. It is required even when every tenant comes from
`config/tenants.ts`: without a SQL or MongoDB `core`, that app stops at start-up.

Tenants in `config/store.ts` each have a key there. On SQL, here one PostgreSQL database per tenant:

```ts
// config/store.ts
import { defineStore } from 'appbee';

const pg = (database: string) =>
	({
		type: 'pg',
		host: process.env.DB_HOST,
		user: 'shop',
		password: process.env.DB_PASSWORD,
		database
	}) as const;

export default defineStore({
	core: pg('shop_core'), // shared: plans, settings
	acme: pg('shop_acme'),
	globex: pg('shop_globex')
});
```

On MongoDB, one database per tenant on the same server:

```ts
// config/store.ts
import { defineStore } from 'appbee';

const mongo = (database: string) =>
	({ type: 'mongodb', connectionString: process.env.MONGO_URL, database }) as const;

export default defineStore({
	core: mongo('shop_core'),
	acme: mongo('shop_acme'),
	globex: mongo('shop_globex')
});
```

A token's tenant can be any connection name, `core` included. Never sign a token with
`tenant: 'core'`: it reaches the data all tenants share, which may include every tenant's record and
credentials.

### Tenant and shared models

A model without `store` uses the tenant's connection. A model with `store` always uses that
connection, whatever the tenant, which suits data every tenant shares:

```ts
// modules/posts/model.ts: each tenant's own posts (SQL: id: v.number(); MongoDB: id: x.objectId())
import { defineModel, v } from 'appbee';

const schema = v.object({ id: v.number(), title: v.string() });

export default defineModel<typeof schema>({ schema, insertKey: 'id', uniqueKeys: ['id'] });
```

```ts
// modules/plans/model.ts: the same plans for every tenant
import { defineModel, v } from 'appbee';

const schema = v.object({ id: v.number(), name: v.string() });

export default defineModel<typeof schema>({
	schema,
	store: 'core',
	insertKey: 'id',
	uniqueKeys: ['id']
});
```

With default routes for both, tokens for `acme` and `globex` see different posts and the same
plans:

```text
POST /posts  { "data": { "title": "Q3" } }   token { id: 1, tenant: 'acme' }
  201 { data: { id: 1, title: 'Q3' } }         stored in shop_acme

GET /posts                                   token { id: 2, tenant: 'globex' }
  200 { data: [], recordCount: 0 }             read from shop_globex

GET /plans                                   either token
  200 { data: [{ id: 1, name: 'free' }, { id: 2, name: 'pro' }], recordCount: 2 }   from shop_core

GET /posts                                   no token, or no tenant claim
  401 { error: 'Unable to determine tenant in a multi tenant env.' }

GET /posts                                   token { id: 3, tenant: 'initech' }
  403 { error: 'Unknown tenant.' }
```

On MongoDB the answers are the same, with string ids such as `'6650c2f1a1b2c3d4e5f60719'`.

In your own handlers, `appState().model.Posts(req)` is already the tenant's model, and
`req.context.tenant` holds the tenant's name. Schema validation keeps it, so a model's schema
doesn't declare `tenant`, and a `tenant` sent in the body or query is ignored.

### Adding tenants without a restart

`config/tenants.ts` tells appbee how to find a tenant that `config/store.ts` doesn't name. On the
tenant's first request appbee calls `resolve`, opens the connection it gives and keeps it. Each
server and worker process does this for itself, so nothing has to be restarted or told about a new
tenant.

Keep the tenants wherever you like. Here they are a model of your own on `core`, which you can extend
with any fields you need (see Extending the Tenants model):

```ts
// modules/tenants/model.ts
import { defineModel, v } from 'appbee';

const schema = v.object({
	id: v.number(), // MongoDB: x.objectId()
	name: v.string(),
	active: v.boolean(),
	database: v.string(),
	paymentsKey: v.string()
});

export default defineModel<typeof schema>({
	schema,
	store: 'core',
	insertKey: 'id',
	uniqueKeys: ['id', 'name']
});
```

```ts
// modules/tenants/controller.ts: no routes, since the model holds credentials
export {};
```

```ts
// config/tenants.ts
import { defineTenants } from 'appbee';

const pg = (database: string) =>
	({
		type: 'pg',
		host: process.env.DB_HOST,
		user: 'shop',
		password: process.env.DB_PASSWORD,
		database
	}) as const;

export default defineTenants({
	async resolve(name, { model }) {
		// name is a unique key, so find gives the one record
		const { data: tenant, error } = await model.Tenants({}).find({ query: { name } });
		if (error) throw new Error(error);
		if (!tenant?.active) return undefined;
		return {
			store: pg(tenant.database),
			security: { payments: { apiKey: tenant.paymentsKey } }
		};
	},
	async list({ model }) {
		const { data, error } = await model.Tenants({}).find({ query: { active: true } });
		if (error) throw new Error(error);
		return data.map((tenant: { name: string }) => tenant.name);
	}
});
```

On MongoDB, give `{ type: 'mongodb', connectionString: process.env.MONGO_URL, database }` as `store`.
Store secrets such as `paymentsKey` encrypted, and decrypt them in `resolve` (see Encrypted fields).

To add a tenant, do these in order. Its next request works:

![Adding a tenant: create the database, run your migrations, create the Tenants record, then issue tokens. On the first request appbee checks the token, calls resolve, opens the connection and answers.](diagrams/add-tenant.svg)

1. Create its database.
2. Run your migrations on it.
3. Create its `Tenants` record. The tenant is live from here, so keep this after the first two: a
   request must not reach a database that isn't ready.
4. Issue tokens with its name as the `tenant` claim, signed with the same `tokenSecret`. With
   `identify`, the tenant's own sign-in route can do this. Without it, do this outside the
   multi-tenant app, where every request already needs a tenant's token.

appbee doesn't create databases; do that with the tools you already use. For the second step, give
`migrate` the new database's `connection`, since the tenant has no record yet: it runs
`migrations/tenant` there (see Migrations). A worker job suits the first three steps, since it needs no
tenant's token and can be run again when it fails:

```ts
// jobs/add-tenant.ts
import { migrate, workerState, type Job } from 'appbee';
import { createDatabase } from '../lib/provision.js'; // your own; safe to run twice
import { pg } from '../lib/connections.js'; // the pg() of config/tenants.ts, moved to a file both use

type NewTenant = { name: string; paymentsKey: string };

export const addTenant: Job<NewTenant> = async ({ name, paymentsKey }) => {
	if (!/^[a-z][a-z0-9]{2,30}$/.test(name) || name === 'core') {
		throw new Error(`'${name}' can't be a tenant's name.`);
	}
	const database = `shop_${name}`;
	await createDatabase(database);
	const { env, model } = workerState();
	await migrate(env.BASE_DIR, { connection: pg(database) });

	const { error } = await model.Tenants({}).create({
		data: { name, database, paymentsKey, active: true }
	});
	if (error) throw new Error(error);
};

declare global {
	interface Jobs {
		addTenant: Job<NewTenant>;
	}
}
```

Check the name before you use it. It becomes part of a database's name, and a tenant named like a
connection in `config/store.ts` would get that connection instead of its own. Give the `Tenants`
table a unique index on `name`, so the same tenant can't be added twice.

#### How a tenant is found

![How appbee finds a tenant: a connection in config/store.ts is used first, then one that is open and was checked lately. Otherwise resolve is called: a store is opened, nothing answers 403, and a failure answers 503 unless the tenant is already open.](diagrams/find-tenant.svg)

What `resolve` does decides the answer:

| `resolve`                    | A request gets            | On the next request         |
| ---------------------------- | ------------------------- | --------------------------- |
| gives `{ store, security? }` | the tenant's data         | the open connection is used |
| gives `undefined` or `null`  | 403 `Unknown tenant.`     | it is called again          |
| throws, or takes over 10 s   | 503 `Tenant unavailable.` | it is called again          |

So throw when the lookup fails, and give `undefined` only when there is no such tenant. The cause of
a 503 is logged, not sent.

- `store` must be the same kind as `core`, SQL or MongoDB. Anything else answers 503.
- `security` is what `utils.useSecurity(tenant)` returns for the tenant. It comes before the
  tenant's key in `config/security.ts`, and can't hold any setting that only `core` may.
- A name in `config/store.ts` always means that connection; `resolve` isn't called for it.
- `resolve` runs once for requests that arrive together, however many they are.
- `config/tenants.ts` needs `useMultiTenant: true`, and is ignored with a warning without it.

Send a request with the tenant's token to check that it works. When it doesn't, the answer says where
to look:

| Answer                                  | Likely cause                                                                                                         |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 401                                     | The token is missing, expired or signed with another `tokenSecret`, or has no `tenant`                               |
| 403 `Unknown tenant.`                   | `resolve` gave nothing: no record with that name, or it isn't active; or `identify` gave `false`                     |
| 403 `This token is for another tenant.` | The token's `tenant` isn't the one `identify` named for the hostname                                                 |
| 503 `Tenant unavailable.`               | `resolve` failed, its `store` is of the wrong kind, or MongoDB refused the connection; see the log                   |
| 500                                     | On SQL, a wrong login or missing tables: a SQL connection is only made at the first query, after the tenant is found |

#### Choosing the tenant from the hostname

When each tenant has its own address, such as `acme.example.com` or a domain it owns, add `identify` to
`config/tenants.ts`. appbee calls it on every request with the hostname, and it names the tenant.
Requests without a token then reach that tenant's database, so sign-in, registration and public pages
can live in the multi-tenant app:

```ts
// config/tenants.ts
import { defineTenants } from 'appbee';

export default defineTenants({
	async identify({ hostname }, { model }) {
		// hostname is a unique key of the Tenants model here, so find gives the one record
		const { data: tenant, error } = await model.Tenants({}).find({ query: { hostname } });
		if (error) throw new Error(error);
		return tenant?.name ?? false;
	},
	resolve // as above
});
```

**A hostname never signs anyone in.** Anyone can open an address, so it only picks the database.
`req.currentUser` still comes only from a valid token, and stays undefined without one. Protect routes
with policies as in any app, and check `req.currentUser` in them, never `req.context.tenant`, which is
now set for visitors too:

```ts
// config/policy.ts
import { definePolicy } from 'appbee';

export default definePolicy({
	'*': 'isSignedIn', // everything needs a token
	post: { '/sessions': true }, // except signing in
	get: { '/catalogue': true } // and what anyone may see
});
```

Check this before you add `identify` to an app you already have. Until then, a request without a token
answers 401 even on a route whose policy is `true`; afterwards it runs.

| `identify` gives           | Without a token           | With a valid token                                                                     |
| -------------------------- | ------------------------- | -------------------------------------------------------------------------------------- |
| a tenant's name            | that tenant's database    | the same if the token is for that tenant, else 403 `This token is for another tenant.` |
| `false`                    | 403 `Unknown tenant.`     | 403 `Unknown tenant.`                                                                  |
| `undefined` or `null`      | 401                       | the token's tenant, as without `identify`                                              |
| throws, or takes over 10 s | 503 `Tenant unavailable.` | 503 `Tenant unavailable.`                                                              |

- Give `false` for a hostname you don't know. Give nothing only for an address that tenants share, such
  as `api.example.com`, where the token decides.
- A token without a `tenant` is refused on a tenant's hostname. An expired or altered one counts as no
  token.
- The name `identify` gives is then looked up as usual: in `config/store.ts` first, then with `resolve`.
  So don't cut it out of the hostname unchecked: `core.example.com` would give visitors the `core`
  database. Name `core` only on purpose, for an operator's own address, and with strict policies.
- `hostname` is in lower case and has no port. Behind a proxy it comes from `X-Forwarded-Host`, if
  `trustProxy` in `config/application.ts` trusts that proxy. Trust only your own proxy, and make sure it
  replaces the header instead of passing on what the client sent.
- A socket uses the hostname it connected to for as long as it is open. It gets a tenant's changes only
  with a valid token for that tenant, never for being on its hostname.
- appbee doesn't keep what `identify` gives. If the query on every request is too much, keep the answers
  for a short time yourself.

#### Where the connection settings come from

appbee opens exactly the `store` that `resolve` gives. It adds nothing from `config/store.ts`, so give
every setting: `type`, `host`, `user`, `password` and `database`. When the tenants are on `core`'s
server and use its login, take them from there:

```ts
import { defineTenants, utils } from 'appbee';

export default defineTenants({
	async resolve(name, { model }) {
		const { data: tenant, error } = await model.Tenants({}).find({ query: { name } });
		if (error) throw new Error(error);
		if (!tenant?.active) return undefined;
		const { core } = utils.useConfig('store'); // here, not at the top of the file
		return { store: { ...core, database: tenant.database } };
	}
});
```

On SQL, do this only when `core` is set up with `host`, `user` and `password`. A `connectionString`
comes before the other settings, `database` included, so every tenant would use `core`'s database. On
MongoDB, `database` is used either way.

#### A login for each tenant

A login that can only reach its own database limits what a mistake or a leaked password exposes. Add
`user` and `password` to the `Tenants` model, create the login along with the database, and give both
in `resolve`:

```ts
import { defineTenants, utils } from 'appbee';

export default defineTenants({
	async resolve(name, { model }) {
		const { data: tenant, error } = await model.Tenants({}).find({
			query: { name },
			relaxExclude: true // the login is in the model's excludes
		});
		if (error) throw new Error(error);
		if (!tenant?.active) return undefined;
		const { decrypt } = await utils.useEncrypt();
		return {
			store: {
				type: 'pg',
				host: process.env.DB_HOST, // or tenant.host, for tenants on different servers
				user: tenant.user,
				password: await decrypt(tenant.password),
				database: tenant.database
			}
		};
	}
});
```

- Encrypt the password with `utils.useEncrypt` before you create or update the record, as
  `password: await encrypt(password)` (see Encrypted fields). Don't hash it with `utils.useHash`: the
  database needs the password itself, and a hash can't be turned back.
- Give the `Tenants` model no routes, and name the login's fields in its `excludes`, so that only
  `resolve` reads them (see Extending the Tenants model).
- To change a password, change it in the database, update the record and call
  `utils.refreshTenant(name)`. New connections with the old password fail in between, so to avoid a
  gap, create a second login, switch the record to it, refresh, and remove the first one later.
- On MongoDB, `user` and `password` are checked against the `admin` database. For a user created in
  the tenant's own database, give a `connectionString` that ends in `?authSource=<database>`, and
  `database` as well.

#### Extending the Tenants model

The `Tenants` model is part of your app, not of appbee. appbee never reads its fields, only what
`resolve` returns, so name them as you like and add any your app needs. Here it gains a plan, a limit
and the tenant's own login:

```ts
// modules/tenants/model.ts
import { defineModel, v, type Infer } from 'appbee';

const schema = v.object({
	id: v.number(), // MongoDB: x.objectId()
	name: v.string(),
	active: v.boolean(),
	database: v.string(),
	user: v.string(),
	password: v.string(), // encrypted
	plan: v.picklist(['free', 'pro']),
	maxUsers: v.optional(v.number())
});
export type Tenant = Infer<typeof schema>;

export default defineModel<typeof schema>({
	schema,
	store: 'core',
	insertKey: 'id',
	uniqueKeys: ['id', 'name'],
	excludes: ['user', 'password'] // left out of every find that doesn't ask for them
});
```

On SQL, add the columns to the table on `core` before you deploy code that uses them, with a default
for the tenants you already have. On MongoDB, existing records don't have the new fields until you
update them, so declare those with `v.optional` or fill them in first.

`resolve` asks for the excluded fields with `relaxExclude`, and passes on what the app needs under
`security`. Despite its name, it can hold any of the tenant's settings:

```ts
// config/tenants.ts
import { defineTenants, utils } from 'appbee';
import type { Tenant } from '../modules/tenants/model.js';

export type TenantSettings = Pick<Tenant, 'plan' | 'maxUsers'>;

export default defineTenants({
	async resolve(name, { model }) {
		const { data, error } = await model.Tenants({}).find({ query: { name }, relaxExclude: true });
		if (error) throw new Error(error);
		const tenant = data as Tenant | undefined;
		if (!tenant?.active) return undefined;
		const { database, user, password, plan, maxUsers } = tenant;
		const settings: TenantSettings = { plan, maxUsers };
		const { decrypt } = await utils.useEncrypt();
		return {
			store: {
				type: 'pg',
				host: process.env.DB_HOST,
				database,
				user,
				password: await decrypt(password)
			},
			security: settings
		};
	}
});
```

Read them anywhere with `utils.useSecurity`, which takes them from memory without a query. This
policy keeps a route for tenants on the `pro` plan:

```ts
// policies/isPro.ts
import { StatusCodes, utils, type NextFunction, type Request, type Response } from 'appbee';
import type { TenantSettings } from '../config/tenants.js';

export default (req: Request, res: Response, next: NextFunction) => {
	const { plan } = utils.useSecurity<TenantSettings>(req.context.tenant);
	if (plan !== 'pro') {
		return res.status(StatusCodes.FORBIDDEN).json({ error: 'This needs the pro plan.' });
	}
	next();
};
```

- After changing a field that `resolve` passes on, call `utils.refreshTenant(name)`. Otherwise
  requests see the old value until the next check, 60 seconds by default.
- For fields that `resolve` doesn't pass on, read the record: `model.Tenants({}).find({ query: { name } })`.
  It comes from `core`, whatever the request's tenant.
- Your own `create` and `update` calls don't run the schema, so check the values first, as with
  `plan` here. A default in the schema isn't filled in either; set it in the call or in the database.
- Data that belongs to one tenant, such as its users or orders, goes in models without `store`, in the
  tenant's own database. Keep `Tenants` for what appbee and your app need to know about the tenant.

#### Moving tenants out of config/store.ts

1. Add `config/tenants.ts` and the `Tenants` model, and create a record for each existing tenant with
   the connection it has now. Nothing changes yet: a name in `config/store.ts` still comes first.
2. Replace `utils.useSource(tenant)` with `await utils.useTenant(tenant)` in jobs, crons and plugins,
   and take the names from `await utils.listTenants()` instead of the store's keys.
3. Remove the tenants' keys from `config/store.ts`, keep `core`, and restart one last time.

Keys in `config/security.ts` can stay: they are used for a tenant whose `resolve` gives no `security`.

#### Suspending or changing a tenant

appbee calls `resolve` again for a tenant in use once 60 seconds have passed since the last time. If
it gives nothing, the tenant's requests answer 403 from then on. If it gives another connection, new
requests use that one. To apply a change at once, call `utils.refreshTenant`:

```ts
// jobs/suspend-tenant.ts
import { utils, workerState, type Job } from 'appbee';

type Suspension = { name: string };

export const suspendTenant: Job<Suspension> = async ({ name }) => {
	const { model } = workerState();
	const { error } = await model.Tenants({}).update({ query: { name }, data: { active: false } });
	if (error) throw new Error(error);
	await utils.refreshTenant(name);
};

declare global {
	interface Jobs {
		suspendTenant: Job<Suspension>;
	}
}
```

- With `config/bus.ts`, `refreshTenant` reaches every server and worker on that Redis. Without it,
  only the process that calls it. A process that misses the message still notices at its next check.
- It rejects when `resolve` fails in the process that calls it.
- It does nothing for a tenant in `config/store.ts`, which only changes with a restart.
- If `resolve` fails for a tenant that is already open, the tenant stays in use and is checked again
  about 5 seconds later. An outage of your registry doesn't stop open tenants, but it does delay a
  suspension.
- The old connection closes once nothing has used it for 30 seconds, so running requests and jobs
  can finish.
- A socket that is already connected stays in the tenant's room until its token expires. Its
  requests answer 403 like any other.

#### Options

```ts
export default defineTenants({
	resolve,
	list,
	recheckEvery: 30, // seconds before a tenant in use is looked up again. Default: 60
	idleTimeout: 900 // seconds unused before a tenant's connection closes. Default: 0, never
});
```

On SQL, every open tenant has its own connection pool in every process. With many tenants, set
`idleTimeout` so the ones that go quiet don't hold connections; the next request opens the tenant
again. Set it longer than any pause your jobs make between two calls on the same source.
`recheckEvery: 0` calls `resolve` on every use.

On MongoDB, tenants found through `config/tenants.ts` whose `store` has the same server and login (the
same connection string, or the same `host`, `port`, `user` and `password`) share one client, and so
one pool, in each process. Each still has its own database.

- The shared client closes once none of its tenants has used it for the times above.
- The pool allows 100 connections to a server unless the connection string sets `maxPoolSize`. A
  tenant with many slow queries can make the others on its client wait; raise it, or give that
  tenant its own login.
- Connections in `config/store.ts`, `core` included, are never shared.

### Outside a request

Code that runs outside a request (the worker, crons, plugins) has no token, so give the model the
tenant's connection with `await utils.useTenant(tenant)`. It gives a tenant in `config/store.ts` and
one found through `config/tenants.ts` alike, opening the connection if it needs to, and `undefined`
when there is no such tenant or it was suspended. Without a connection, a tenant model's calls throw.

`utils.useSource` is for fixed connections, not for tenants:

|                                   | `utils.useSource(name)`                        | `await utils.useTenant(name)`    |
| --------------------------------- | ---------------------------------------------- | -------------------------------- |
| Use it for                        | `core`, `archive` and other shared connections | any tenant                       |
| A name in `config/store.ts`       | its connection                                 | its connection                   |
| A tenant from `config/tenants.ts` | `undefined`, even while it's open              | its connection, opened if needed |
| Any other name                    | `undefined`                                    | `undefined`                      |

Put the tenant in each job's data, and broadcast to the tenant's sockets, which are in the room
`` `tenant:${tenant}` ``:

```ts
// modules/posts/controller.ts: the server queues the job with its tenant
post('/:id/summarise', async (req, res) => {
	const { useQueue } = appState();
	const queue = useQueue!('post-summaries');
	const job = await queue.addJob({
		tenant: req.context.tenant,
		id: Number(req.context.params.id)
	});
	res.status(StatusCodes.ACCEPTED).json({ data: { jobId: job.id } });
});
```

```ts
// worker.ts
import { ObjectId } from 'mongodb';
import { work, workerState, utils } from 'appbee';

await work(import.meta.dirname, () => {
	const { useWorker, useBus, model } = workerState();
	const bus = useBus();

	// SQL
	const postSummariesWorker = useWorker('post-summaries');
	postSummariesWorker.processJob(async (job) => {
		const { tenant, id } = job.data as { tenant: string; id: number };
		const source = await utils.useTenant(tenant);
		if (!source) return; // gone or suspended since the job was queued
		const Posts = model.Posts({ source });
		const { data, error } = await Posts.update({ query: { id }, data: { summarised: true } });
		if (error) throw new Error(error);
		bus.broadcast({ verb: 'update', room: 'posts', data }, `tenant:${tenant}`);
	});

	// MongoDB
	const noteSummariesWorker = useWorker('note-summaries');
	noteSummariesWorker.processJob(async (job) => {
		const { tenant, id } = job.data as { tenant: string; id: string };
		const source = await utils.useTenant(tenant);
		if (!source) return; // gone or suspended since the job was queued
		const Notes = model.Notes({ source });
		const { data, error } = await Notes.update({
			query: { id: new ObjectId(id) },
			data: { summarised: true }
		});
		if (error) throw new Error(error);
		bus.broadcast({ verb: 'update', room: 'notes', data }, `tenant:${tenant}`);
	});
});
```

A cron that visits every tenant loops over the names that `list` in `config/tenants.ts` gives:

```ts
const { model } = workerState();
for (const tenant of await utils.listTenants()) {
	const source = await utils.useTenant(tenant);
	if (!source) continue;
	const Posts = model.Posts({ source });
	await Posts.destroy({ query: { 'created <': cutoff } });
}
```

When the tenants are in `config/store.ts` instead, take the names from there, leaving out shared
connections. The loop stays the same:

```ts
const tenants = Object.keys(utils.useConfig('store')).filter((name) => name !== 'core');
```

- Call `useTenant` in each job, and before `useSecurity(tenant)`, rather than keeping a source
  between jobs: the tenant may have been suspended or moved since.
- It throws when the tenant can't be looked up or opened, so a job fails and can be retried.
- `listTenants` throws when `config/tenants.ts` has no `list`. It gives only what `list` gives, so a
  tenant in `config/store.ts` is missing unless `list` names it too.

### Realtime

A socket that connects with a tenant's token joins that tenant's room, `` `tenant:${tenant}` ``.
Writes through the default `post`, `put`, `patch` and `destroy` routes over the socket reach that
tenant's sockets only, on SQL and MongoDB alike:

```ts
// in the browser: one socket per tenant, each with its tenant's token
const acme = io('https://api.example.com', { auth: { token: acmeToken } });
const globex = io('https://api.example.com', { auth: { token: globexToken } });

acme.on('comets', (comet) => {
	// { verb: 'create', room: 'posts', data: { id: 7, title: 'Q3' } }
	// (on MongoDB: data: { id: '6650c1f2a1b2c3d4e5f60718', title: 'Q3' })
});
globex.on('comets', () => {
	// never called for acme's changes
});

acme.emit('post', { path: '/posts', body: { data: { title: 'Q3' } } }, () => {});
```

In your own handlers, `publishCreate(req.aware(), data)` and the others send the change to the
request's tenant in the same way. Elsewhere, name the room:

```ts
const bus = useBus();
bus.broadcast({ verb: 'update', room: 'posts', data: post }, `tenant:${tenant}`);
```

A model change published without a tenant is dropped, so it never reaches another tenant.

## Tokens

`utils.useToken()` resolves to `{ sign, verify }`, which issue and check the tokens appbee reads on
every request: JWTs signed with `core.tokenSecret` from `config/security.ts` (HS256), for every
tenant. It works on the server and in the worker, which can sign a token for a link in an e-mail. Sign
the claims you want in `req.currentUser` when a user signs in:

```ts
// modules/auth/controller.ts
import { Route, StatusCodes, appState, utils, type PostContext } from 'appbee';

const { post } = Route('Auth', '/auth');

post('/login', async (req, res) => {
	const { email, password } = (req.context as PostContext<{ email: string; password: string }>)
		.data;
	const { model } = appState();
	const Users = model.Users(req);
	// The model's excludes hide password, so relax them for this one read.
	const { data: user, error } = await Users.find({
		query: { email },
		relaxExclude: true,
		includes: 'id, password, role'
	});
	if (error) {
		return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}

	const { verify } = await utils.useHash();
	if (!user || !(await verify(password, user.password))) {
		return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Wrong email or password.' });
	}
	const { sign } = await utils.useToken();
	const token = await sign({ id: user.id, role: user.role });
	res.status(StatusCodes.OK).json({ data: { token } });
});
```

The same code works on SQL and MongoDB models: email is a unique key, so `find` returns one record
(or none for an unknown email), and on MongoDB its `id` is the string id. Passwords are stored
hashed, as under Password hashes.

The client sends the token as `Authorization: Bearer <token>`, or as `auth.token` on the socket.
appbee checks it on every request and puts its claims in `req.currentUser`:

```ts
const { get } = Route('Users', '/users');

get('/me', (req, res) => {
	res.status(StatusCodes.OK).json({ data: req.currentUser });
});
```

```
POST /auth/login  { "data": { "email": "ann@example.com", "password": "s3cret-pass" } }
  200 { data: { token: 'eyJhbGciOiJIUzI1NiIs...' } }
GET /users/me     Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
  200 { data: { id: 1, role: 'admin', iat: 1798145287, exp: 1798231687 } }
```

- A missing, altered, expired or foreign token leaves `req.currentUser` undefined; it doesn't answer
  401 by itself. Refuse such requests with a policy (see Policies).
- Tokens expire after `core.tokenExpiresIn`: a day by default, seconds, a duration such as
  `'2h'`, or `false` for no expiry. Claims with their own `exp` keep it.
- A token can't be withdrawn before it expires, so keep the expiry short for powerful claims.
- Anyone holding a token can read its claims: they are signed, not encrypted. Put ids and roles in
  it, never passwords or other secrets.
- In a multi-tenant app, the `tenant` claim picks the tenant, or must match the one the hostname
  names (see Multi-tenancy).

`verify(token)` checks a token yourself, for one that arrives another way, such as a link in an
e-mail. It resolves to the claims, or `undefined` for a bad or expired token:

```ts
const { verify } = await utils.useToken();
const claims = await verify(tokenFromLink);
if (!claims) {
	return res.status(StatusCodes.BAD_REQUEST).json({ error: 'This link has expired.' });
}
```

Without `core.tokenSecret`, `sign` and `verify` both resolve to `undefined` and log an error.

## Password hashes

`utils.useHash()` resolves to `{ hash, verify }`, for storing the passwords people sign in with, so that
the database never holds them in plain text. For a secret your app must read back, see Encrypted
fields. `hash(plain)` makes a salted scrypt hash, and `verify(plain, stored)` says
whether a password matches one. Hash when a user signs up:

```ts
// modules/auth/controller.ts
import { Route, StatusCodes, appState, use, utils, v, type PostContext } from 'appbee';

const { post } = Route('Auth', '/auth');

const signupSchema = v.object({
	data: v.object({
		email: v.pipe(v.string(), v.email()),
		password: v.pipe(v.string(), v.minLength(10))
	})
});

post('/signup', use.schema(signupSchema), async (req, res) => {
	const { email, password } = (req.context as PostContext<{ email: string; password: string }>)
		.data;
	const { hash } = await utils.useHash();
	const hashed = await hash(password);
	if (!hashed) {
		return res
			.status(StatusCodes.INTERNAL_SERVER_ERROR)
			.json({ error: 'Could not save the password.' });
	}
	const { model } = appState();
	const Users = model.Users(req);
	const { data, error, status } = await Users.create({
		data: { email, password: hashed, role: 'member' }
	});
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.CREATED).json({ data }); // without password, with excludes: ['password']
});
```

The same code works on SQL and MongoDB models. Check a password with `verify`, as the sign-in under
Tokens does, and change it by checking the old one first:

```ts
// modules/users/controller.ts
const { post } = Route('Users', '/users');

post('/me/password', async (req, res) => {
	const { current, next } = (req.context as PostContext<{ current: string; next: string }>).data;
	const { model } = appState();
	const Users = model.Users(req);
	const id = req.currentUser?.id;
	const { data: user } = await Users.find({
		query: { id },
		relaxExclude: true,
		includes: 'password'
	});

	const { verify, hash } = await utils.useHash();
	if (!user || !(await verify(current, user.password))) {
		return res.status(StatusCodes.FORBIDDEN).json({ error: 'The current password is wrong.' });
	}
	const { error, status } = await Users.update({
		query: { id },
		data: { password: await hash(next) }
	});
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.OK).json({ data: { changed: true } });
});
```

- A hash is 161 characters: 128 hex characters of hash, a dot, and 32 of salt, such as
  `5a94fb44…dcff08262.0e60f327…1708e698c`. Give the column room for it.
- The salt is random, so the same password hashes differently each time; compare with `verify`,
  never by hashing again.
- `verify` resolves to `true` or `false`, never throws, and answers `false` for a stored value that
  isn't a hash. It takes the same time whichever part of the hash differs.
- `hash` resolves to `undefined` only if it fails, for a value that isn't a string. It hashes an empty
  string like any other, so check passwords' length before hashing, as `signupSchema` does.
- Hashes made by appbee 1.x, with a shorter salt, still verify.

## Encrypted fields

`utils.useEncrypt()` resolves to `{ encrypt, decrypt, reencrypt }`, for secrets your app must read back, such as
a tenant's database password or a customer's API key. Which one to use depends on whether you ever
need the value again:

|                 | `utils.useHash()`                 | `utils.useEncrypt()`                        |
| --------------- | --------------------------------- | ------------------------------------------- |
| Use it for      | the passwords people sign in with | passwords and keys your app sends elsewhere |
| Getting it back | never; `verify` only compares     | `decrypt`, with the same key                |
| Needs           | nothing                           | `encryptionKey` in `config/security.ts`     |
| When it fails   | `undefined` or `false`            | throws                                      |

Make a key with `openssl rand -base64 32`, and keep it outside the database and the repository:

```ts
// config/security.ts
import { defineSecret } from 'appbee';

export default defineSecret({
	core: {
		tokenSecret: process.env.APP_SECRET!,
		encryptionKey: process.env.APP_ENCRYPTION_KEY! // not the same as tokenSecret
	}
});
```

Encrypt before you store, and name the field in the model's `excludes`:

```ts
// modules/integrations/controller.ts
import { Route, StatusCodes, appState, use, utils, v, type PostContext } from 'appbee';

const { post } = Route('Integrations', '/integrations');

const schema = v.object({
	data: v.object({ service: v.string(), apiKey: v.pipe(v.string(), v.minLength(1)) })
});

post('/', use.schema(schema), async (req, res) => {
	const { service, apiKey } = (req.context as PostContext<{ service: string; apiKey: string }>)
		.data;
	const { encrypt } = await utils.useEncrypt();
	const { model } = appState();
	const { data, error, status } = await model.Integrations(req).create({
		data: { service, apiKey: await encrypt(apiKey) }
	});
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.CREATED).json({ data }); // without apiKey, with excludes: ['apiKey']
});
```

Ask for the field and decrypt it where you use it:

```ts
const { data: integration } = await model.Integrations(req).find({
	query: { id },
	relaxExclude: true
});
const { decrypt } = await utils.useEncrypt();
const apiKey = await decrypt(integration.apiKey);
```

- **Keep the key safe.** Without it, nothing it encrypted can be read again. Back it up, and give the
  same key to every server and worker. To replace it, see
  [Changing the encryption key](#changing-the-encryption-key).
- `encryptionKey` belongs on `core`, and one key serves every tenant; on a tenant it stops the app at
  start-up. In production, so does one shorter than 32 characters.
- Encryption is AES-256-GCM. `decrypt` throws when the key is a different one, when the stored value
  was changed, and for a value `encrypt` didn't make, such as one still in plain text.
- appbee doesn't encrypt for you: a model stores what you give it, so every `create` and `update` of
  the field, the default handlers' included, needs an `encrypt`.
- The same text encrypts differently each time, so you can't filter, search or put a unique index on
  the field.
- An encrypted value starts with `v1.` and is about a third longer than the text, plus 41 characters:
  a 20-character password takes 67. Give the column room for it.

### Changing the encryption key

1. Give every server and worker the new key, and the old one in `previousEncryptionKeys`. From then on
   `encrypt` uses the new one, and `decrypt` reads what either encrypted:

   ```ts
   // config/security.ts
   export default defineSecret({
   	core: {
   		tokenSecret: process.env.APP_SECRET!,
   		encryptionKey: process.env.APP_ENCRYPTION_KEY!,
   		previousEncryptionKeys: process.env.APP_ENCRYPTION_KEY_OLD
   			? [process.env.APP_ENCRYPTION_KEY_OLD]
   			: []
   	}
   });
   ```

2. Go over every encrypted field and store what `reencrypt` gives. It answers with the same text when
   the new key made the value already, so this can be stopped and started again:

   ```ts
   const { reencrypt } = await utils.useEncrypt();
   const { data } = await model.Integrations(req).find({ query: {}, limit: 0, relaxExclude: true });
   for (const { id, apiKey } of data) {
   	const moved = await reencrypt(apiKey);
   	// The old value in the query keeps a change that someone made in between.
   	if (moved !== apiKey) {
   		await model.Integrations(req).update({ query: { id, apiKey }, data: { apiKey: moved } });
   	}
   }
   ```

3. When a run finds nothing left to change, take the old key out of `previousEncryptionKeys`. Keep it
   for as long as you keep backups made before the change: they can't be read without it.

A server that has only the old key can't read what one with the new key stored. With more than one,
first give them all the new key as a previous one, then swap the two.

## Policies

A policy is a request guard in `policies/`, named after its file and switched on per route in
`config/policy.ts`. It answers to refuse the request or calls `next()` to let it through. `true`
and `false` in the config are the built-in `allowAll` and `denyAll`.

```ts
// policies/isSignedIn.ts
import { StatusCodes, type Request, type Response, type NextFunction } from 'appbee';

export default (req: Request, res: Response, next: NextFunction) => {
	if (!req.currentUser) {
		return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Please sign in.' });
	}
	next();
};
```

```ts
// policies/isAdmin.ts
import { StatusCodes, type Request, type Response, type NextFunction } from 'appbee';

export default (req: Request, res: Response, next: NextFunction) => {
	if (req.currentUser?.role !== 'admin') {
		return res.status(StatusCodes.FORBIDDEN).json({ error: 'Only admins can do that.' });
	}
	next();
};
```

Policies run after the middlewares and before the route's own handlers. A policy named in the
config with no file in `policies/` stops the server at start-up.

## Middlewares

Every default export in `middlewares/` runs before every route, REST and socket alike. They see the
parsed `req.context` and `req.currentUser`. Their order follows the folder listing, so keep each
one independent of the others.

```ts
// middlewares/request-log.ts
import { log, type RequestHandler } from 'appbee';

const requestLog: RequestHandler = (req, res, next) => {
	log.info(`${req.method} ${req.path}`);
	next?.();
};

export default requestLog;
```

## Captchas

`use.captcha()` is a handler that answers with a new captcha, and `use.verifyCaptcha()` is a
middleware that checks the answer before your handler runs:

```ts
// modules/users/controller.ts
import { Route, StatusCodes, appState, use, type PostContext } from 'appbee';

const { get, post } = Route('Users', '/users');

// Declare fixed paths before parameterised ones: '/:id?' would match '/captcha' too.
get('/captcha', use.captcha());
get('/:id?');

post('/signup', use.verifyCaptcha(), async (req, res) => {
	// The verifier has removed captcha and captchaToken: data holds the record only.
	const { data: user } = req.context as PostContext;
	const { model } = appState();
	const Users = model.Users(req);
	const { data, error, status } = await Users.create({ data: user });
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.CREATED).json({ data });
});
```

`GET /users/captcha` answers `{ data, token }`. `data` is the captcha image, SVG markup encoded for
a URL, and `token` is a signed token that holds a hash of the answer, never the answer itself.
Send the answer back as `captcha` and the token as `captchaToken`, in `data`:

```ts
// in the browser
const response = await fetch('/users/captcha');
const { data: image, token } = await response.json();
document.querySelector('img#captcha').src = `data:image/svg+xml,${image}`;

// once the user has typed what the image shows
const answer = await fetch('/users/signup', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({
		data: { email: 'ann@example.com', name: 'Ann', captcha: typed, captchaToken: token }
	})
});
// 201 { data: { id: 1, email: 'ann@example.com', name: 'Ann' } }
// 400 { error: 'Invalid captcha.' }
```

- Once the answer is right, the verifier removes `captcha` and `captchaToken` from `req.context`,
  so they never reach a record or a filter.
- The answer ignores case and surrounding spaces: `Ab3xY`, `ab3xy` and `AB3XY ` all match.
- A captcha is valid for 5 minutes and allows one attempt, right or wrong. A wrong guess, a second
  use of the same token, an expired token or a missing field all answer 400
  `{ error: 'Invalid captcha.' }`, so fetch a new captcha after each attempt.
- With `config/bus.ts`, used tokens are recorded in Redis, so a token works once across all your
  servers. Without it, each server keeps its own record, and a token could be used once per server.
- Over the socket, the reply to `get` carries the token beside `data`:
  `socket.emit('get', { path: '/users/captcha' }, ({ status, data, token }) => {})`.

To read other fields, name them:

```ts
post(
	'/contact',
	use.verifyCaptcha({ answerField: 'answer', tokenField: 'challenge' }),
	async (req, res) => {
		// req.context.data: { message, answer, challenge }
		res.status(StatusCodes.OK).json({ data: { sent: true } });
	}
);
```

### Before a default update or delete

On `put`, `patch` and `destroy`, `use.verifyCaptcha()` works as a guard before the default handler.
The model's schema doesn't need to declare the captcha fields:

```ts
const { put, patch, destroy } = Route('Users', '/users');

put('/:id', use.verifyCaptcha());
patch('/:id', use.verifyCaptcha());
destroy('/:id', use.verifyCaptcha());
```

`PUT` and `PATCH` send the fields in `data`, beside the changes. `DELETE` has no body, so send them
in the query string:

```ts
// in the browser
await fetch('/users/7', {
	method: 'PUT',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ data: { name: 'Ann B', captcha: typed, captchaToken: token } })
});
// 200 { data: { id: 7, email: 'ann@example.com', name: 'Ann B' } }

const query = new URLSearchParams({ captcha: typed, captchaToken: token });
await fetch(`/users/7?${query}`, { method: 'DELETE' });
// 200 { data: { id: 7, email: 'ann@example.com', name: 'Ann B' } }
```

Over the socket, the same: `socket.emit('put', { path: '/users/7', body: { data: { ... } } })` and
``socket.emit('delete', { path: `/users/7?${query}` })``.

A default create can't take a captcha: functions passed to `post` replace the default create, so
check the captcha in your own handler, as in `/signup` above.

## Excel downloads

`use.excelExport()` is a handler that sends content the client built, such as the table on screen,
back as an Excel download, named by the server:

```ts
// modules/reports/controller.ts
import { Route, use } from 'appbee';

const { post } = Route('Reports', '/reports');

post('/export', use.excelExport());
```

Post the content as `data.content`, as an HTML table or tab-separated text, both of which Excel
opens, and an optional `data.storeName` for the file name:

```ts
// in the browser
const table = document.querySelector('table#users')!.outerHTML;
const res = await fetch('/reports/export', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ data: { storeName: 'Users report', content: table } })
});
if (res.ok) {
	const link = document.createElement('a');
	link.href = URL.createObjectURL(await res.blob());
	link.download = 'users.xls';
	link.click();
	URL.revokeObjectURL(link.href);
}
```

- The answer is the content unchanged, as `application/vnd.ms-excel`, with the file name
  `<appName>_<storeName>.xls`: `Shop_Users_report.xls` for `appName: 'Shop'`. Characters other
  than letters, digits, `.`, `_` and `-` become `_`. Without `storeName` the file is `Shop.xls`.
- A missing or empty `content` answers 400 `{ error: 'content must be a non-empty string.' }`.
- The browser always saves the answer as a file; it never shows it as a page.

## Deleting uploaded files

`use.unlink()` is a handler that deletes files from the upload folder, `view.staticDir` plus
`application.uploadDir` (`public/uploads` for `staticDir: 'public'` and `uploadDir: 'uploads'`).
It deletes whatever names it is sent, so guard it with a policy:

```ts
// modules/uploads/controller.ts
import { Route, use } from 'appbee';

const { post } = Route('Uploads', '/uploads');

post('/remove', use.unlink());
```

```ts
// config/policy.ts
import { definePolicy } from 'appbee';

export default definePolicy({
	'*': true,
	post: {
		'/uploads/remove': ['isSignedIn', 'isAdmin'] // see Policies
	}
});
```

Send the names in `files`, as a comma-separated string or an array, in `data` like a record, at the
top level of the body, or in the query string:

```
POST /uploads/remove     { "data": { "files": "7.png, avatars/7.png" } }
  200 { text: 'Files successfully deleted' }
POST /uploads/remove     { "files": ["7.png", "8.png"] }
  200 { text: 'Files successfully deleted' }
DELETE /uploads/remove?files=7.png,8.png
  200 { text: 'Files successfully deleted' }
DELETE /uploads/remove?files=../config/security.ts
  400 { error: 'Invalid file path' }
POST /uploads/remove     {}
  400 { error: 'There are no files' }
```

- Names are paths inside the upload folder; `avatars/7.png` reaches a subfolder. A name that leads
  outside the folder refuses the whole request, and nothing is deleted.
- A name that doesn't exist is skipped and logged; the answer is still 200.
- It works on `post`, `put`, `patch` and `destroy`, including on a module with a model, whose
  schema doesn't need to declare `files`: `destroy('/remove', use.unlink())` takes
  `DELETE /uploads/remove?files=7.png`.

## Uploads to S3

`use.media()` gives the routes that [svesta](https://steveesamson.github.io/svesta)'s S3 uploads
call. With them, a svesta store's `.s3` sends files straight from the browser to an S3 bucket, or
any S3-compatible store. Your server only signs, checks and finishes the uploads; the files never
pass through it. Install the AWS SDK:

```sh
npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
```

Mount the routes under the path you give svesta's `s3`:

```ts
// modules/uploads/controller.ts
import { Route, use } from 'appbee';

const { post } = Route('Uploads', '/uploads');

use.media({
	bucket: 'my-bucket',
	publicBaseUrl: 'https://cdn.example.com',
	// Each user's files under their own prefix; false answers 403.
	authorize: (req) => (req.currentUser ? { keyPrefix: `users/${req.currentUser.id}/` } : false)
})(post);
```

```ts
// in the browser, with svesta
Transport.configure({ BASE_URL: 'https://api.example.com', s3: '/uploads' });
```

`use.media({ ... })` returns a function that takes the route's `post` and adds five `POST` routes
under the mount point:

| Route                  | What it does                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `/multipart/presign`   | Checks the file's type and size, makes its key, and signs one `PUT`, or starts a multipart one. |
| `/multipart/signparts` | Signs the `PUT` of each part asked for.                                                         |
| `/multipart/complete`  | Finishes a multipart upload, then removes the file if it is larger than allowed.                |
| `/multipart/abort`     | Aborts a multipart upload, freeing its parts.                                                   |
| `/multipart/delete`    | Deletes uploaded files by URL: the ones a form took out, once the record is saved.              |

These are the paths svesta 1.2.2 and later call; svesta 1.2.1 calls `/presign`,
`/multipart/sign-parts` and `/delete`.

Guard them with a policy, as any route: `post: { '/uploads/multipart/presign': 'isSignedIn', ... }`.
`authorize` runs after the policies.

| Option               | Default                             | What it does                                                                                                |
| -------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `bucket`             | required                            | The bucket files go to.                                                                                     |
| `s3`                 | a client from the environment       | An `S3Client`, or the config to make one (`region`, `credentials`, `endpoint` for S3-compatibles).          |
| `authorize`          | every caller under `uploads/`       | `(req) => ({ keyPrefix }) \| false`, sync or async. A thrown error with a 4xx `status` answers with it.     |
| `publicBaseUrl`      | none                                | Answers carry `publicUrl`: this, `/`, then the key. Without it svesta puts the key in the record.           |
| `rules`              | `DEFAULT_MEDIA_RULES`               | What may be uploaded: `{ category, mimeTypes, maxSize }` each. `mimeTypes` takes `image/*`.                 |
| `multipartThreshold` | 16 MiB                              | Files up to this size go up in one `PUT`, larger ones in parts.                                             |
| `partSize`           | 8 MiB                               | The size of each part, at least 5 MiB. Raised for files that would need over 10,000 parts.                  |
| `presignExpiresIn`   | `900`                               | How long a signed URL lasts, in seconds.                                                                    |
| `keyFromUrl`         | `publicBaseUrl` taken off, or a key | `(url) => key`: how `/multipart/delete` reads a key back from a URL, if svesta's `resolveUrl` makes others. |

`DEFAULT_MEDIA_RULES` allows images (JPEG, PNG, GIF, WebP and AVIF, no SVG) up to 25 MiB, MP4,
WebM and QuickTime videos up to 5 GiB, and PDF, text, CSV and Office documents up to 512 MiB.
Import it to build on it:

```ts
import { DEFAULT_MEDIA_RULES, use } from 'appbee';

use.media({
	bucket: 'my-bucket',
	rules: [
		...DEFAULT_MEDIA_RULES,
		{ category: 'audio', mimeTypes: ['audio/*'], maxSize: 100 * 1024 * 1024 }
	]
});
```

- Keys are made by the server only: `<keyPrefix><category>/<yyyy>/<mm>/<uuid>.<ext>`. Every route
  that takes a key or URL back refuses (403) one that isn't under the caller's prefix or not of
  that shape, so nobody can sign, finish or delete someone else's file. `/multipart/delete` refuses
  the whole request if any URL is not the caller's, and deletes nothing.
- A single `PUT` is signed with the file's type and size, so S3 refuses any other file. Parts are
  not, so `/multipart/complete` checks the finished file's size and removes it if it is too large.
- Errors answer `{ error, code }` with their status: 400 for a bad body, 403, 413 `FILE_TOO_LARGE`,
  415 `UNSUPPORTED_MEDIA_TYPE`, 404 `UPLOAD_NOT_FOUND`, 422, 502 for a storage error (its details
  are only logged) and 503 when S3 asks to slow down.
- Finishing or aborting an upload twice is fine: a retry after a lost answer succeeds.

The bucket needs some setup of its own:

- CORS that allows `PUT` from your site and exposes the `ETag` header, which multipart uploads
  need:
  ```json
  [
  	{
  		"AllowedOrigins": ["https://your-app.example"],
  		"AllowedMethods": ["PUT"],
  		"AllowedHeaders": ["*"],
  		"ExposeHeaders": ["ETag"],
  		"MaxAgeSeconds": 3000
  	}
  ]
  ```
- A lifecycle rule that deletes incomplete multipart uploads after a day, for uploads left behind
  when a tab closes.
- For the server's credentials: `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` and
  `s3:AbortMultipartUpload` on `arn:aws:s3:::my-bucket/*`.

## Plugins

A plugin is a function exported from a file in `plugins/`, shared by the server and the worker.
Extend the global `Plugins` interface with each plugin's name and its function type; that type is
what `plugin` from `appState()` (on the server) or `workerState()` (in the worker) holds under that
name. A plugin that holds state, such as a client or a set of
rules, returns one shared instance:

```ts
// plugins/acl.ts
class Acl {
	private static instance: Acl;
	private rules = new Map<string, Set<string>>([
		['admin', new Set(['posts:read', 'posts:write', 'posts:delete'])],
		['editor', new Set(['posts:read', 'posts:write'])],
		['reader', new Set(['posts:read'])]
	]);

	public static getInstance(): Acl {
		if (!Acl.instance) {
			Acl.instance = new Acl();
		}
		return Acl.instance;
	}

	can(role: string, action: string): boolean {
		return this.rules.get(role)?.has(action) ?? false;
	}
}

export const acl = (): Acl => {
	return Acl.getInstance();
};

declare global {
	interface Plugins {
		acl: () => Acl;
	}
}
```

Call the plugin where you need it, here in a guard before the default `destroy` handler:

```ts
// modules/posts/controller.ts
import { Route, StatusCodes, appState } from 'appbee';

const { destroy } = Route('Posts', '/posts');

destroy('/:id', (req, res, next) => {
	const { plugin } = appState();
	const acl = plugin.acl();
	const role = `${req.currentUser?.role ?? ''}`;
	if (!acl.can(role, 'posts:delete')) {
		return res.status(StatusCodes.FORBIDDEN).json({ error: 'You may not delete posts.' });
	}
	next?.(); // continue to the default destroy
});
```

In a job, take `plugin` from `workerState()` instead: `appState()` is the server's, and is empty in
the worker.

```ts
// jobs/purge-drafts.ts
import { log, workerState, type Job } from 'appbee';

export const purgeDrafts: Job<string> = async (role) => {
	const { plugin } = workerState();
	const acl = plugin.acl();
	if (!acl.can(role, 'posts:delete')) {
		log.warn(`purgeDrafts: ${role} may not delete posts.`);
		return;
	}
	// ...delete the drafts
};

declare global {
	interface Jobs {
		purgeDrafts: Job<string>;
	}
}
```

A plugin can also be a plain helper. Declare its parameters and result the same way:

```ts
// plugins/text.ts
export const slugify = (text: string): string =>
	text
		.toLowerCase()
		.trim()
		.replace(/[^a-z0-9]+/g, '-');

declare global {
	interface Plugins {
		slugify: (text: string) => string;
	}
}
```

A plugin that uses another one imports its function, since a plugin file runs in both processes:

```ts
// plugins/pricing.ts
import { slugify } from './text.js';

const CURRENCY = 'NGN';

export const formatPrice = (kobo: number): string =>
	new Intl.NumberFormat('en-NG', { style: 'currency', currency: CURRENCY }).format(kobo / 100);

export const priceLabel = (title: string, kobo: number): string =>
	`${slugify(title)}: ${formatPrice(kobo)}`;

declare global {
	interface Plugins {
		formatPrice: (kobo: number) => string;
		priceLabel: (title: string, kobo: number) => string;
	}
}
```

```ts
// modules/products/controller.ts
import { Route, StatusCodes, appState } from 'appbee';

const { get } = Route('Products', '/products');

get('/:id/label', async (req, res) => {
	const { model, plugin } = appState();
	const Products = model.Products(req);
	const { data, error } = await Products.find({
		query: { id: req.context.params.id }
	});
	if (error || !data) {
		return res.status(StatusCodes.NOT_FOUND).json({ error: 'No such product.' });
	}
	const label = plugin.priceLabel(data.title, data.price);
	res.status(StatusCodes.OK).json({ data: { label } }); // 'blue-mug: ₦4,500.00'
});
```

- Plugins are meant to be used inside routes: take `plugin` from `appState()` inside a route
  handler, or from `workerState()` inside a job or a cron. At the top of a controller or
  middleware file, plugins aren't loaded yet, so `plugin` is `undefined` and calling one throws
  at start-up (`Cannot read properties of undefined`).
- A name that no plugin exports is `undefined`.
- Names are shared by all files in `plugins/`. When two files export the same name, the file later
  in alphabetical order wins, so keep names distinct.
- Export only plugins from `plugins/`, as named exports: every named export becomes a plugin,
  and a default export becomes one named `default`. Keep other code, such as the `Acl` class,
  unexported or in another folder.
- Each process loads a plugin file once, so a shared instance, like the `Acl` above, lives for
  the life of the process. The server and the worker each have their own.

## Jobs

A job is a function exported from a file in `jobs/`, which the worker runs from a Redis queue
(BullMQ), so slow work leaves the request. Every named export in `jobs/` becomes a job. Extend the
global `Jobs` interface with each job's name and its type; that type is what `job` from
`workerState()` holds under that name. The server doesn't load jobs, so `appState()` has no `job`:

```ts
// jobs/send-sms.ts
import { log, type Job } from 'appbee';

type Sms = { to: string; text: string };

export const sendSms: Job<Sms> = async ({ to, text }) => {
	log.info(`SMS to ${to}: ${text}`);
	// call your SMS provider here
};

declare global {
	interface Jobs {
		sendSms: Job<Sms>;
	}
}
```

`Job` types what a job takes:

| Type        | Call                             | Takes                                  |
| ----------- | -------------------------------- | -------------------------------------- |
| `Job<Sms>`  | `job.sendSms({ to, text })`      | an `Sms`; a misspelt field is an error |
| `Job`       | `job.sendEmail({ to: 'a@b.c' })` | any object, unchecked                  |
| `Job<void>` | `job.cleanUpSessions()`          | nothing                                |

- Give the function and its `Jobs` entry the same type, as above. TypeScript doesn't compare the two.
- A `Job` returns nothing. For one whose result you use, write its function type in `Jobs` instead,
  such as `countPosts: () => Promise<number | undefined>`.
- A queue's data isn't checked, whatever the type says: parse it in the job when it matters.

The server adds a job to a queue (it needs `config/bus.ts`), and the worker runs it with
`useWorker('sms').processJob(...)` as shown under [Server and worker](#server-and-worker):

```ts
// modules/users/controller.ts
import { Route, StatusCodes, appState, type PostContext } from 'appbee';

const { post } = Route('Users', '/users');

post('/:id/welcome', async (req, res) => {
	const { data } = req.context as PostContext<{ phone: string }>;
	const { useQueue } = appState(); // set when config/bus.ts exists
	const queue = useQueue!('sms');
	const job = await queue.addJob({ to: data.phone, text: 'Welcome!' });
	res.status(StatusCodes.ACCEPTED).json({ data: { jobId: job.id } });
});
```

### Jobs that use models

The worker loads the models too: `workerState().model.Posts({})` is the model that
`appState().model.Posts(req)` is on the server, on `core` (see Connections). In a multi-tenant app,
pass the tenant's connection instead, as under Multi-tenancy. Job data is stored as JSON, so send
ids, not records, and expect a MongoDB id to arrive as a string.

The server queues one job per record, here on a SQL model and on a MongoDB model:

```ts
// modules/posts/controller.ts (SQL)
import { Route, StatusCodes, appState } from 'appbee';

const { post } = Route('Posts', '/posts');

post('/:id/summarise', async (req, res) => {
	const { useQueue } = appState();
	const queue = useQueue!('post-summaries');
	const job = await queue.addJob({
		id: Number(req.context.params.id)
	});
	res.status(StatusCodes.ACCEPTED).json({ data: { jobId: job.id } });
});
```

```ts
// modules/notes/controller.ts (MongoDB)
import { Route, StatusCodes, appState } from 'appbee';

const { post } = Route('Notes', '/notes');

post('/:id/summarise', async (req, res) => {
	// The id goes into the job as its hex string.
	const { useQueue } = appState();
	const queue = useQueue!('note-summaries');
	const job = await queue.addJob({
		id: `${req.context.params.id}`
	});
	res.status(StatusCodes.ACCEPTED).json({ data: { jobId: job.id } });
});
```

The worker reads each record, updates it, and tells signed-in clients:

```ts
// worker.ts
import { ObjectId } from 'mongodb';
import { utils, work, workerState } from 'appbee';

const summarise = (text: string) => text.slice(0, 140);

await work(import.meta.dirname, () => {
	const { useWorker, useBus, model } = workerState();
	const bus = useBus();

	const postSummariesWorker = useWorker('post-summaries');
	postSummariesWorker.processJob(async (job) => {
		const Posts = model.Posts({ source: utils.useSource('core') });
		const { data: post, error } = await Posts.find({ query: { id: job.data.id } });
		if (error || !post) {
			throw new Error(error ?? `No post ${job.data.id}`); // the job fails
		}
		const updated = await Posts.update({
			query: { id: post.id },
			data: { summary: summarise(post.body) }
		});
		if (updated.error) {
			throw new Error(updated.error);
		}
		bus.broadcast({ verb: 'update', room: 'posts', data: updated.data }, 'authenticated');
		return { id: post.id }; // the job's result
	});

	const noteSummariesWorker = useWorker('note-summaries');
	noteSummariesWorker.processJob(async (job) => {
		const Notes = model.Notes({ source: utils.useSource('core') });
		const id = new ObjectId(`${job.data.id}`); // model calls need the ObjectId, not the string
		const { data: note, error } = await Notes.find({ query: { id } });
		if (error || !note) {
			throw new Error(error ?? `No note ${job.data.id}`);
		}
		const updated = await Notes.update({ query: { id }, data: { summary: summarise(note.body) } });
		if (updated.error) {
			throw new Error(updated.error);
		}
		bus.broadcast({ verb: 'update', room: 'notes', data: updated.data }, 'authenticated');
		return { id: job.data.id };
	});
});
```

- A model's own `publishUpdate` broadcasts nothing in the worker, which has no socket request:
  use `bus.broadcast(...)` as above. See [Realtime](#realtime) for the rooms.
- Errors from a model come back as `{ error }`, not as exceptions. Throw them, as above, so the job
  is marked failed instead of completed.
- With a string id, the MongoDB `find` above matches nothing and the job fails with
  `No note ...`.

The server can follow its jobs with `on('completed')` and `on('failed')` on the same queue:

```ts
const { useQueue } = appState();
const queue = useQueue!('post-summaries');

queue.on('completed', (event) => log.info(event)); // { jobId: '7', returnvalue: { id: 12 }, ... }
queue.on('failed', (event) => log.warn(event)); // { jobId: '8', failedReason: 'No post 99', ... }
```

A completed job is removed from Redis at once; the last 5000 failed jobs are kept.

### Several kinds of job in one queue

`addJob` takes a tag as its second argument, which the worker reads as `name`. Without one, the name is the
queue's:

```ts
// modules/orders/controller.ts
import { Route, StatusCodes, appState } from 'appbee';

const { post } = Route('Orders', '/orders');

post('/:id/receipt', async (req, res) => {
	const { useQueue } = appState();
	const job = await useQueue!('mail').addJob({ orderId: Number(req.context.params.id) }, 'receipt');
	res.status(StatusCodes.ACCEPTED).json({ data: { jobId: job.id } });
});
```

```ts
// worker.ts
import { work, workerState } from 'appbee';

await work(import.meta.dirname, () => {
	const { useWorker, job: jobs } = workerState();
	useWorker('mail').processJob(async ({ name, data }) => {
		if (name === 'receipt') await jobs.sendReceipt(data);
		else if (name === 'reminder') await jobs.sendReminder(data);
		else throw new Error(`mail: unknown job '${name}'`); // it fails, and is kept
	});
});
```

- `useQueue(name)` adds jobs and `useWorker(name)` runs them; the other way round throws. Each gives the
  same object every time for a name. The worker process has `useQueue` too, so a job can queue another.
- Both have `on('completed' | 'failed', handler)`, which hears of the queue's jobs whichever process ran
  them.

## Events between processes

The bus that broadcasts to sockets also carries events between your own processes. `useBus()`, from
`appState()` or `workerState()`, gives `emit`, `on` and `once`. Here the worker announces that an import
ended, and every server clears what it kept in memory:

```ts
// jobs/import-prices.ts
import { workerState, type Job } from 'appbee';

export const importPrices: Job<{ file: string }> = async ({ file }) => {
	// ...read the file and store the prices
	const { useBus } = workerState();
	useBus().emit('shop:prices-imported', { file, count: 1200 });
};

declare global {
	interface Jobs {
		importPrices: Job<{ file: string }>;
	}
}
```

```ts
// index.ts
import { appState, log, serve } from 'appbee';
import { priceCache } from './lib/price-cache.js'; // your own Map

await serve(import.meta.dirname);

const { useBus } = appState(); // after serve, which connects it
const bus = useBus();

const stop = bus.on('shop:prices-imported', ({ file, count }) => {
	priceCache.clear();
	log.info(`${count} prices from ${file}`);
});
bus.once('shop:prices-imported', () => log.info('The first import since start-up'));

// stop() removes that listener only
```

| Call                      | What it does                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `emit(event, data)`       | Sends an object to every listener of the event, in every process, this one included |
| `on(event, fn)`           | Calls `fn(data)` each time, and returns a function that stops it                    |
| `once(event, fn)`         | Calls `fn(data)` the first time only                                                |
| `broadcast(change, room)` | Sends a `comets` message to browsers instead (see [Realtime](#realtime))            |

- Without `config/bus.ts` a server's events stay in that process. With it they go through Redis, to every
  process on that Redis, so start their names with your app's.
- Data travels as JSON: a `Date` arrives as a string.
- Events aren't kept. A process that is down misses them, and all that are up receive them. For work that
  must be done, once, use a queue (see [Jobs](#jobs)).

### Using Redis

`useRedis()` gives the connected [node-redis](https://github.com/redis/node-redis) client that appbee uses,
for a cache or a counter of your own:

```ts
// plugins/cached.ts: keeps what load() gives for some seconds
import { appState } from 'appbee';

export const cached = async <T>(key: string, seconds: number, load: () => Promise<T>) => {
	const { useRedis } = appState();
	if (!useRedis) return load(); // no config/bus.ts
	const redis = useRedis();
	const kept = await redis.get(`shop:${key}`);
	if (kept) return JSON.parse(kept) as T;
	const value = await load();
	await redis.set(`shop:${key}`, JSON.stringify(value), {
		expiration: { type: 'EX', value: seconds }
	});
	return value;
};

declare global {
	interface Plugins {
		cached: <T>(key: string, seconds: number, load: () => Promise<T>) => Promise<T>;
	}
}
```

```ts
// modules/rates/controller.ts
import { Route, StatusCodes, appState, utils } from 'appbee';

const { get } = Route('Rates', '/rates');

get('/', async (_req, res) => {
	const { plugin } = appState();
	const rates = await plugin.cached('rates', 60, async () => {
		const { data, error } = await utils.useFetch().get('/rates');
		if (error) throw new Error(error);
		return data;
	});
	res.status(StatusCodes.OK).json({ data: rates });
});
```

- `appState()` is the server's, so this plugin doesn't cache in the worker. There, take `useRedis` from
  `workerState()`, where it is always set.
- Don't close the client or subscribe with it: appbee shares and closes it. For messages, use the bus.

## Loading related records

A model's `resolveResult` receives the records each find returns, and returns them with fields
from related records added. `utils.useDataLoader()` does the loading: it runs one `find` per
related model, however many records there are, instead of one per record. This is the usual way
to load related records on MongoDB. On SQL, join the related table in the model's `pipeline`
instead (see [Pipelines](#pipelines)).

Here each post carries its author's id in `authorId` and its team's in `teamId`:

```ts
// modules/users/model.ts and modules/teams/model.ts (MongoDB)
const users = v.object({
	id: x.objectId(),
	name: v.string(),
	email: v.string(),
	avatar: v.string()
});
const teams = v.object({ id: x.objectId(), title: v.string() });
```

```ts
// modules/posts/model.ts (MongoDB)
import {
	defineModel,
	appState,
	utils,
	v,
	x,
	type Infer,
	type IncludeMap,
	type ResolveData
} from 'appbee';

const schema = v.object({
	id: x.objectId(),
	title: v.string(),
	authorId: x.objectId(),
	teamId: x.objectId()
});
type Post = Infer<typeof schema>;

export default defineModel<typeof schema>({
	schema,
	store: 'blog',
	insertKey: 'id',
	uniqueKeys: ['id'],
	async resolveResult(input: ResolveData<Post>, includeMap: IncludeMap) {
		const { model } = appState();
		const aware = this.aware!(); // the connection this find used: the request's tenant, say
		const load = utils.useDataLoader<Post>();
		return load({
			name: 'posts', // shown in errors and debug logs
			input,
			pipeline: [
				{
					model: model.Users(aware),
					from: 'authorId',
					to: 'id',
					includes: includeMap['users'] ?? 'name,avatar',
					map: 'name=>authorName'
				},
				{
					model: model.Teams(aware),
					from: 'teamId',
					to: 'id',
					includes: includeMap['teams'] ?? 'title',
					map: 'title=>team' // a post has a title of its own
				}
			]
		});
	}
});
```

```
GET /posts
  200 { data: [
    { id: '6650…923', title: 'Hello', authorId: '6650…921', teamId: '6650…901',
      authorName: 'Ann', avatar: 'ann.png', team: 'Platform' }
  ], recordCount: 1 }
```

- `resolveResult` runs on every find of the model: `GET` routes, your own handlers, the pager,
  and the results of `create`, `update` and `destroy` (which answer through `find`), so socket
  broadcasts carry the loaded fields too.
- Write it as a method, not an arrow function: `this` is the model, and `this.aware!()` builds the
  related models on the same connection.
- `input` is one record or a list, and the loader returns the same shape. Without a
  `resolveResult`, a model returns its records as they are.
- The related models run their own `resolveResult`, so a user's model can load further records
  in turn.

### What a request includes

`includeMap` comes from the find's `includes`, split per model. `includes` lists fields as
`model:fields`, with `|` between models; fields without a model are the model's own:

```ts
// includes                         includeMap
// (none) or 1                      { posts: 1 }
// 'title,authorId'                 { posts: 'title,authorId' }
// 'title,authorId|users:name'      { posts: 'title,authorId', users: 'name' }
// 'users:!'                        { users: '!' }
```

So the model above lets a request choose the related fields, as in
`GET /posts?includes=users:name,email|teams:title`, and falls back to its own defaults when the
request says nothing. A related model's entry set to `!` skips that loader, and `1` loads every
field. When `includes` lists the model's own fields, list each loader's `from` field as well
(`authorId` above): a record without it makes the find fail with an error naming the loader.

### The loader's options

Each entry of `pipeline` loads one related model:

- `model`: the related model. `from`: the field on your records that holds the related key.
  `to`: the field on the related model that the key matches, usually `id`.
- `includes`: `'name,email'` adds those fields only, and `1` adds every field except the related
  record's `id`. An entry without `includes`, or with `'!'`, is skipped.
- `map`: renames the added fields, as `'from=>to'` pairs:
  `map: 'name=>authorName,email=>authorEmail'` adds `authorName` and `authorEmail`.
- Several entries load several models, all at once.

Your records' own fields win: a loaded field whose name a record already has is dropped (without
its `map`, the team's `title` above would be), so use `map` to rename it. A record whose key
matches nothing comes back unchanged. `debug: true` logs each step.

### In your own handlers

The loader also works on records you already have, outside `resolveResult`. Here comments carry
their author's id in `authorId`, and the comments model has no `resolveResult` of its own:

```ts
// modules/comments/controller.ts
import { Route, StatusCodes, appState, utils } from 'appbee';

const { get } = Route('Comments', '/comments');

get('/with-authors', async (req, res) => {
	const { model } = appState();
	const Comments = model.Comments(req);
	const Users = model.Users(req);

	const { data: comments, error } = await Comments.find({ query: {} });
	if (error || !comments) {
		return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	const load = utils.useDataLoader();
	const data = await load({
		name: 'comment authors',
		input: comments,
		pipeline: [{ model: Users, from: 'authorId', to: 'id', includes: 'name', map: 'name=>author' }]
	});
	res.status(StatusCodes.OK).json({ data });
});
```

## Paging through records

`utils.useDataPager` walks through every record that matches a filter, one page at a time, so a job
or cron can handle a large collection without loading it whole. It works on SQL and MongoDB models
alike. `onPage` receives each page and, except on the last page, a `next` function that loads the
following one:

```ts
// jobs/newsletter.ts: e-mail every active user, 500 at a time
import { log, utils, workerState, type Job } from 'appbee';
import { sendMail } from '../lib/mail.js'; // your own mailer

export const sendNewsletter: Job<void> = () =>
	new Promise<void>((done) => {
		const { model } = workerState();
		const Users = model.Users({ source: utils.useSource('core') });
		const { start } = utils.useDataPager<{ id: number; email: string }>({
			model: Users,
			params: { status: 'active' }, // the find query
			includes: 'id,email', // default 1: every field
			LIMIT: 500, // the page size; default 200
			onPage: async (users, next) => {
				for (const { email } of users) {
					await sendMail(email);
				}
				if (next) next();
				else done();
			},
			onError: (error) => log.error(`newsletter: ${error}`)
		});
		start();
	});

declare global {
	interface Jobs {
		sendNewsletter: Job<void>;
	}
}
```

- Pages follow the model's key order. With 5 matching records and `LIMIT: 2`, `onPage` receives 2,
  2 and 1 records, and `next` is `undefined` with the last page.
- Call `next()` when you are ready for the next page, after your own work for this page, so only one
  page is in memory at a time. Not calling it stops the paging.
- If a page fails to load, `onError` receives the error and `onPage` is called once more with an
  empty page and no `next`. Without `onError`, the error is logged.
- `params` filters as in `find`, on MongoDB too: `params: { authorId: id }` with a string id matches
  an `x.objectId()` field.
- Pages are read by offset. Records that stop matching `params` while you page, because you updated
  or deleted them, shift the later pages, and some records are skipped. Page on a filter your own
  work doesn't change, or collect the ids first.

## Calling other APIs

`utils.useFetch()` is a small HTTP client for calling another API from the server, the worker or a
plugin, typically another appbee app. It never throws: every call resolves to the response body
plus its `status`, or to `{ error, status }`:

```ts
// worker.ts, inside the work() callback: set the base URL and headers once
import { utils } from 'appbee';

const { configure } = utils.useFetch();
configure('https://billing.example.com', {
	headers: {
		'content-type': 'application/json', // keep it: these headers replace the defaults
		authorization: `Bearer ${process.env.BILLING_TOKEN}`
	}
});
```

```ts
// jobs/invoice.ts
import { utils } from 'appbee';

type Invoice = { id: number; customerId: number; amount: number };

export const createInvoice = async (input: {
	customerId: number;
	amount: number;
}): Promise<Invoice | undefined> => {
	const { post } = utils.useFetch();
	const { data, error, status } = await post<Invoice>('/invoices', input);
	if (error) {
		throw new Error(`Billing answered ${status}: ${error}`);
	}
	return data; // { id: 31, customerId: 7, amount: 5000 }
};

declare global {
	interface Jobs {
		createInvoice: (input: { customerId: number; amount: number }) => Promise<Invoice | undefined>;
	}
}
```

| Call                                         | Request                                                  |
| -------------------------------------------- | -------------------------------------------------------- |
| `get('/invoices', { status: 'open' })`       | `GET /invoices?status=open`                              |
| `post('/invoices', { amount: 5000 })`        | `POST /invoices` with `{ "data": { "amount": 5000 } }`   |
| `put('/invoices/31', { amount: 4000 })`      | `PUT /invoices/31` with `{ "data": { "amount": 4000 } }` |
| `destroy('/invoices/31', { reason: 'dup' })` | `DELETE /invoices/31?reason=dup`                         |
| `uploadFile('/invoices/31/pdf', form)`       | `POST` with a `FormData` body, as `multipart/form-data`  |

- `post` and `put` send the record inside `data`, as an appbee route expects. An API that wants the
  record itself receives `{ "data": { ... } }`. There is no `patch`.
- `get` and `destroy` send their second argument as the query string.
- `head` and `options` send no request: they always answer `{ status: 200 }`.

What a call resolves to:

```ts
const { get, post, destroy } = utils.useFetch();

await get('/invoices/31');
// 200 with { data: { id: 31 } } gives { data: { id: 31 }, status: 200 }: the body, plus status
await post('/invoices', {});
// 400 with { error: 'Invalid input.' } gives { error: 'Invalid input.', status: 400 }: the body's
// error, else its message
await get('/report.html');
// 502 with an HTML body gives { error: 'Bad Gateway', status: 502 }: the status text
await destroy('/invoices/31');
// 204 gives { status: 204 }
await get('/invoices/31'); // server down
// { error: 'fetch failed', status: 444 }
```

A JSON array comes back as `data`: `[1, 2]` gives `{ data: [1, 2], status: 200 }`.

Configuration:

- `configure(baseUrl, options?)` sets the base URL and merges `options` (a `fetch` `RequestInit`)
  into the defaults. `setOptions(options)` merges options only.
- Both apply to the whole process: every `useFetch()` shares one base URL and one set of options,
  so one process talks to one API this way.
- Every path is appended to the base URL, so once it is set, pass paths, not full URLs.
- Options are merged one level deep: `headers` replaces the default headers as a whole. Without
  `'content-type': 'application/json'` in it, `post` and `put` send their JSON as `text/plain`, and
  an appbee API doesn't read the body.

## One value or a list

`utils.asArray(value)` gives an array: a list as it is, one value in a list, and nothing at all as
`[]`. Use it for input that may come as one value or several, such as a repeated query parameter
(`?tag=a` gives `'a'`, `?tag=a&tag=b` gives `['a', 'b']`):

```ts
import { utils } from 'appbee';

utils.asArray(['a', 'b']); // ['a', 'b']
utils.asArray('a'); // ['a']
utils.asArray(undefined); // []
```

Any falsy value gives `[]`, so `0`, `''` and `false` are lost: `utils.asArray(0)` is `[]`, not
`[0]`.

## Awaiting without try/catch

`utils.raa(promise)` ("resolve async await") waits for a promise and never throws. It resolves to
`{ data }` when the promise resolves and to `{ error, status? }` when it rejects, the same shape the
models answer with, so one `if (error)` handles both:

```ts
// modules/reports/controller.ts
import { Route, StatusCodes, utils } from 'appbee';
import { buildDailyReport } from './report.js'; // your own async function

const { get } = Route('Reports', '/reports');

get('/daily', async (req, res) => {
	const { data, error, status } = await utils.raa(buildDailyReport(req));
	if (error) {
		return res.status(status ?? StatusCodes.INTERNAL_SERVER_ERROR).json({ error });
	}
	res.status(StatusCodes.OK).json({ data });
});
```

- A value without `data` or `error` is wrapped: `{ total: 3 }` gives `{ data: { total: 3 } }`, and
  an array `[1, 2]` gives `{ data: [1, 2] }`.
- A value that has `data` or `error` already comes back as it is: `{ data: rows, recordCount: 2 }`
  or `{ error: 'Not found', status: 404 }` keep every field.
- A rejection gives its message as `error`: `new Error('boom')` gives `{ error: 'boom' }`, and a
  rejected string is the message itself.
- `status` is set when the error says what it means: a `status` or `statusCode` from 400 to 599 on
  the error, 409 for a duplicate key and 400 for other constraint errors, on every database appbee
  supports. Otherwise it is unset, which you answer as 500.

Model calls don't need `raa`: they never reject, and already answer `{ data }` or
`{ error, status }`, with the same statuses:

```ts
const { model } = appState();
const Users = model.Users(req);
const { error, status } = await Users.create({ data: { email: 'ann@example.com' } });
// email already taken on SQLite:
// error: "insert into `users` ... UNIQUE constraint failed: users.email", status: 409
```

A database error's message holds the SQL, so log it rather than send it to clients. Pass `raa` a promise
of an object or an array: one that resolves to nothing, a number or a string gives a confusing
`error` instead of `data`.

## Crons

A cron is a scheduled task. Describe one with `defineCron`, conventionally in `crons/`, and add it
in the worker with `utils.useCronMaster.add(...)`, as shown under
[Server and worker](#server-and-worker). appbee does not load `crons/` by itself.

```ts
// crons/nightly-report.ts
import { defineCron, log } from 'appbee';

export default defineCron({
	key: 'nightly-report', // unique; adding the same key again replaces the schedule
	name: 'Nightly report',
	schedule: '0 2 * * *', // cron syntax: 02:00 every day
	timeZone: 'Africa/Lagos', // default: the server's time zone
	enabled: true, // false adds it stopped
	immediate: false, // true also runs it once when added, if enabled
	task: () => {
		log.info('Building the nightly report');
	}
});
```

- `schedule` takes five fields (minute, hour, day of month, month, day of week) or six, with seconds
  first: `'*/30 * * * * *'` runs every 30 seconds.
- `immediate: true` runs the task once when it is added, but only when `enabled` is `true`.
- An error the task throws or rejects with is logged as `Cron <name> (<key>) failed:`, and the
  schedule keeps running. An `immediate` run that fails doesn't stop `add` either.
- Crons run in the process that adds them. Add them in one worker process only: every process that
  adds a cron runs it.

### Managing schedules

`utils.useCronMaster` keeps the schedules of its process by key:

```ts
// worker.ts, inside the work() callback
import { utils, workerState } from 'appbee';

const { add, has, stop, start, evict } = utils.useCronMaster;
const { job } = workerState();

const cancel = add({
	key: 'cleanup',
	name: 'Clean up expired sessions',
	schedule: '*/15 * * * *', // every 15 minutes
	timeZone: '', // the server's time zone
	enabled: true,
	immediate: false,
	task: async () => {
		await job.cleanUpSessions(); // a function in jobs/, declared on Jobs
	}
});
if (!cancel) {
	// the expression was invalid: nothing was scheduled
}

has('cleanup'); // true
utils.useCronMaster.length; // how many schedules this process holds, running or not
stop('cleanup'); // pauses it; true if the key exists
start('cleanup'); // resumes it, or starts one added with enabled: false
evict('cleanup'); // stops and forgets it; start('cleanup') now answers false
cancel?.(); // the same as evict; cancel is undefined when add failed
```

- Adding a cron with a key that exists replaces it: the old schedule stops and the new one runs.
  An invalid `schedule` still removes the old one, and `add` returns `undefined`.
- `stopAll()` pauses every schedule but keeps them, so `start(key)` resumes each. Call it before
  `closeWorker()` so no run starts while the worker shuts down:

```ts
process.on('SIGTERM', async () => {
	const { stopAll } = utils.useCronMaster;
	stopAll();
	await closeWorker();
	process.exit(0);
});
```

### A run at a set time

`dateToCronExpression(date)` turns a date into a schedule for that minute, read in the process's
time zone, so leave `timeZone` empty to match: `dateToCronExpression(new Date(2027, 0, 15, 9, 30))` is `'30 9 15 1 *'`. The expression has no
year, so it matches again every year. For a single run, evict the cron from its own task:

```ts
// inside the work() callback
const { add, evict, dateToCronExpression } = utils.useCronMaster;
const { job } = workerState();

const at = new Date(Date.now() + 2 * 60 * 60 * 1000); // two hours from now
const key = `reminder-${invoiceId}`;
add({
	key,
	name: `Invoice ${invoiceId} reminder`,
	schedule: dateToCronExpression(at),
	timeZone: '',
	enabled: true,
	immediate: false,
	task: async () => {
		evict(key);
		await job.sendReminder({ invoiceId });
	}
});
```

### Schedules kept in the database

Schedules added in code are lost when the worker restarts. To keep schedules that users create, store
them in a model named `Service`, and call `init` when the worker starts. `init` reads every `Service`
record whose `status` is `'running'` or `'starting'` and queues each, with `command: 'start'`, on the
`cronJobs` queue. Your worker turns each job back into a cron:

```ts
// modules/service/model.ts (SQL; on MongoDB, id: x.objectId())
import { defineModel, v } from 'appbee';

const schema = v.object({
	id: v.number(),
	name: v.string(),
	action: v.string(), // the job to run, from jobs/
	cronExpression: v.string(),
	timeZone: v.string(),
	params: v.string(), // JSON, passed to the job
	createdBy: v.number(),
	status: v.picklist(['running', 'starting', 'stopped'])
});

export default defineModel<typeof schema>({ schema, insertKey: 'id', uniqueKeys: ['id'] });
```

```ts
// worker.ts
import { work, workerState, utils } from 'appbee';

await work(import.meta.dirname, () => {
	const { useWorker, job } = workerState();
	const { add, init } = utils.useCronMaster;

	const cronJobsWorker = useWorker('cronJobs');
	cronJobsWorker.processJob(async ({ data }) => {
		const { id, name, action, cronExpression, timeZone, params, command } = data;
		if (command === 'start') {
			const run = job[action as keyof Jobs];
			add({
				key: `service-${id}`,
				name,
				schedule: cronExpression,
				timeZone,
				enabled: true,
				immediate: false,
				task: () => run(JSON.parse(params))
			});
		}
	});

	init({ source: utils.useSource('core') });
});
```

Each job's data holds the record's `id`, `name`, `action`, `timeZone`, `cronExpression`, `params`
and `createdBy`, plus `command`. `init` only queues the jobs; what a job does is up to your worker.

## Logging

`log` is appbee's logger, for your code too. It has `debug`, `info`, `warn` and `error`, which take
the same arguments as `console`:

```ts
import { log } from 'appbee';

log.info('Imported posts', { count: 12 });
log.error('Payment failed', err);
```

Messages below the current level are dropped. The level is `info` unless you set it:

- `APPBEE_LOG_LEVEL=debug` (or `info`, `warn`, `error`, `silent`) in the environment.
- `setLogLevel('warn')` in code, which wins over the environment. `setLogLevel(undefined)` goes
  back to the environment's level, and `'silent'` turns logging off.

`setLogger` sends everything, appbee's own messages included, to another logger. Anything with the
four methods works, such as pino or winston, or your own:

```ts
// index.ts
import { serve, setLogger, setLogLevel, type Logger } from 'appbee';

const json =
	(level: string) =>
	(message: unknown, ...rest: unknown[]) =>
		process.stdout.write(JSON.stringify({ level, time: Date.now(), message, rest }) + '\n');

const jsonLogger: Logger = {
	debug: json('debug'),
	info: json('info'),
	warn: json('warn'),
	error: json('error')
};

setLogger(jsonLogger);
setLogLevel(process.env.NODE_ENV === 'production' ? 'warn' : 'debug');

await serve(import.meta.dirname);
```

The logger is set per process: set it in the worker's entry file too.

## Exports

Everything `appbee` exports, with where it is explained or an example. All of it comes from the one
entry point: `import { serve, type Request } from 'appbee'`.

### Functions and values

| Export                                                                                                            | Use it to                                              | See                                                   |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| `serve`, `close`                                                                                                  | Start and stop the server                              | [Server and worker](#server-and-worker)               |
| `work`, `closeWorker`                                                                                             | Start and stop the worker                              | [Server and worker](#server-and-worker)               |
| `appState`, `workerState`                                                                                         | Reach models, plugins, queues, the bus and settings    | [What the state holds](#what-the-state-holds)         |
| `defineApp`, `defineStore`, `defineSecret`, `definePolicy`, `defineBus`, `defineView`, `defineSmtp`, `defineLDAP` | Write a file in `config/`                              | [Configuration](#configuration)                       |
| `defineTenants`                                                                                                   | Find tenants while the app runs                        | [Multi-tenancy](#multi-tenancy)                       |
| `defineModel`                                                                                                     | Describe a model                                       | [Models](#models)                                     |
| `defineCron`                                                                                                      | Describe a schedule                                    | [Crons](#crons)                                       |
| `defineMigration`, `migrate`, `MigrationError`                                                                    | Change databases                                       | [Migrations](#migrations)                             |
| `Route`, `definePreCreate`                                                                                        | Declare routes, and add fields before a default create | [Routes](#routes)                                     |
| `useSchema`                                                                                                       | Validate with a model's own rules                      | [useSchema](#the-models-own-schemas-with-useschema)   |
| `v`, `x`                                                                                                          | Write schemas: all of valibot, and `x.objectId()`      | [Schemas and status codes](#schemas-and-status-codes) |
| `StatusCodes`                                                                                                     | Name HTTP statuses                                     | [Schemas and status codes](#schemas-and-status-codes) |
| `log`, `setLogger`, `setLogLevel`                                                                                 | Log, and choose where to and how much                  | [Logging](#logging)                                   |
| `DEFAULT_MEDIA_RULES`                                                                                             | Build on the default upload rules                      | [Uploads to S3](#uploads-to-s3)                       |

`use` holds handlers and middlewares for routes:

| Member              | Use it to                           | See                                                          |
| ------------------- | ----------------------------------- | ------------------------------------------------------------ |
| `use.schema`        | Validate a request                  | [Validating a request](#validating-a-request-with-useschema) |
| `use.captcha`       | Answer with a captcha               | [Captchas](#captchas)                                        |
| `use.verifyCaptcha` | Check its answer                    | [Captchas](#captchas)                                        |
| `use.excelExport`   | Send content back as an Excel file  | [Excel downloads](#excel-downloads)                          |
| `use.unlink`        | Delete uploaded files               | [Deleting uploaded files](#deleting-uploaded-files)          |
| `use.media`         | Sign uploads that go straight to S3 | [Uploads to S3](#uploads-to-s3)                              |

`utils` holds functions for handlers, jobs, crons and plugins:

| Member                                 | Use it to                                          | See                                                                 |
| -------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------- |
| `utils.useConfig`                      | Read a file in `config/`                           | [Reading configuration](#reading-configuration)                     |
| `utils.useSecurity`                    | Read your own settings, per tenant                 | [config/security.ts](#configsecurityts)                             |
| `utils.useSource`                      | Get a connection of `config/store.ts`              | [Connections](#connections)                                         |
| `utils.useTenant`, `utils.listTenants` | Get a tenant's connection, and every tenant's name | [Outside a request](#outside-a-request)                             |
| `utils.refreshTenant`                  | Apply a tenant's change at once                    | [Suspending or changing a tenant](#suspending-or-changing-a-tenant) |
| `utils.useToken`                       | Sign and check tokens                              | [Tokens](#tokens)                                                   |
| `utils.useHash`                        | Hash and check passwords                           | [Password hashes](#password-hashes)                                 |
| `utils.useEncrypt`                     | Encrypt what the app must read back                | [Encrypted fields](#encrypted-fields)                               |
| `utils.useDataLoader`                  | Load related records                               | [Loading related records](#loading-related-records)                 |
| `utils.useDataPager`                   | Walk through many records                          | [Paging through records](#paging-through-records)                   |
| `utils.useFetch`                       | Call another API                                   | [Calling other APIs](#calling-other-apis)                           |
| `utils.useCronMaster`                  | Add, stop and start schedules                      | [Crons](#crons)                                                     |
| `utils.asArray`                        | Take one value or a list                           | [One value or a list](#one-value-or-a-list)                         |
| `utils.raa`                            | Await without try/catch                            | [Awaiting without try/catch](#awaiting-without-trycatch)            |

### Schemas and status codes

`v` is the whole of [valibot](https://valibot.dev), so you don't install it. `x` holds what appbee adds to
it: `x.objectId()`, for MongoDB. `StatusCodes` comes from `http-status-codes`:

```ts
// lib/parse-order.ts
import { StatusCodes, v, x } from 'appbee';

const orderSchema = v.object({
	customer: x.objectId('customer must be a customer id'),
	email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email()),
	items: v.pipe(
		v.array(
			v.object({ sku: v.string(), quantity: v.pipe(v.number(), v.integer(), v.minValue(1)) })
		),
		v.minLength(1, 'Order at least one item.')
	),
	delivery: v.optional(v.picklist(['standard', 'express']), 'standard')
});
export type Order = v.InferOutput<typeof orderSchema>;

export const parseOrder = (input: unknown) => {
	const { success, output, issues } = v.safeParse(orderSchema, input);
	return success
		? { status: StatusCodes.OK, order: output }
		: { status: StatusCodes.BAD_REQUEST, error: issues.map(({ message }) => message).join('; ') };
};
```

```ts
parseOrder({ customer: '6650c1f2a1b2c3d4e5f60718', email: ' Ann@X.com ', items: [] });
// { status: 400, error: 'Order at least one item.' }
```

### Configuration types

Each `define*` function types what you give it, so a config file needs none of these. They are for code
that builds or reads settings:

| Type                                     | What it types                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| `AppConfig`                              | `config/application.ts`                                                    |
| `StoreConfig`, `StoreConfigMap`          | One connection, and the whole of `config/store.ts`                         |
| `SecretConfig<T>`, `SecurityCore`        | `config/security.ts` with your settings `T`, and what appbee reads in it   |
| `PolicyConfig`                           | `config/policy.ts`                                                         |
| `RedisStoreConfig`                       | `config/bus.ts`                                                            |
| `ViewConfig`, `SMTPConfig`, `LdapConfig` | `config/view.ts`, `config/smtp.ts` and `config/ldap.ts`                    |
| `TenantsConfig`                          | `config/tenants.ts`                                                        |
| `TenantConfig`                           | What `resolve` gives: `{ store, security? }`                               |
| `TenantContext`, `TenantRequest`         | What `resolve`, `list` and `identify` get: `{ model }`, and `{ hostname }` |
| `Configuration`, `ConfigKeys`            | Everything `utils.useConfig` reads, and the names it takes                 |

```ts
// lib/settings.ts
import {
	utils,
	type AppConfig,
	type ConfigKeys,
	type Configuration,
	type LdapConfig,
	type PolicyConfig,
	type RedisStoreConfig,
	type SMTPConfig,
	type StoreConfig,
	type StoreConfigMap,
	type ViewConfig
} from 'appbee';

/** What two apps in one repository share; each spreads it into its own defineApp. */
export const sharedApp: Omit<AppConfig, 'appName' | 'port'> = {
	host: '0.0.0.0',
	spa: false,
	ioTransport: ['websocket'],
	useMultiTenant: false,
	bodyLimit: 512 * 1024
};

export const pg = (database: string): StoreConfig => ({
	type: 'pg',
	host: process.env.DB_HOST,
	user: 'shop',
	password: process.env.DB_PASSWORD,
	database
});

/** defineStore({ core: pg('shop_core'), ...stores(['reports', 'archive']) }) */
export const stores = (names: string[]): StoreConfigMap =>
	Object.fromEntries(names.map((name) => [name, pg(`shop_${name}`)]));

/** definePolicy({ '*': 'isSignedIn', delete: adminOnly('/users/:id', '/posts/:id') }) */
export const adminOnly = (...paths: `/${string}`[]): PolicyConfig['delete'] =>
	Object.fromEntries(paths.map((path) => [path, ['isSignedIn', 'isAdmin']]));

export const redis: RedisStoreConfig = { url: process.env.REDIS_URL };
export const views: ViewConfig = { staticDir: 'public', viewDir: 'views' };

/** The options a mail client takes, without appbee's sender. */
export const mailOptions = ({ sender: _sender, ...options }: SMTPConfig) => options;
export const ldapUrl = ({ host, port }: LdapConfig) => `ldap://${host}:${port}`;

/** A configuration that must be there: const smtp = requireConfig('smtp') */
export const requireConfig = <K extends ConfigKeys>(name: K): NonNullable<Configuration[K]> => {
	const config = utils.useConfig(name);
	if (!config) throw new Error(`config/${name}.ts is missing.`);
	return config;
};
```

The tenant types let you keep the lookups of `config/tenants.ts` in a file of their own and test them:

```ts
// lib/tenant-lookup.ts
import type { SecretConfig, TenantConfig, TenantContext, TenantRequest } from 'appbee';
import { pg } from './settings.js';

export type Settings = { payments: { apiKey: string } };
/** The type of config/security.ts: core's secrets, and Settings for core and each tenant. */
export type Secrets = SecretConfig<Settings>;

type Tenant = { name: string; active: boolean; database: string; paymentsKey: string };

const findOne = async (
	{ model }: TenantContext,
	query: Partial<Tenant> & { hostname?: string }
) => {
	const { data, error } = await model.Tenants({}).find<Tenant>({ query });
	if (error) throw new Error(error); // a failed lookup, not a missing tenant
	return data;
};

export const resolve = async (name: string, context: TenantContext) => {
	const tenant = await findOne(context, { name });
	if (!tenant?.active) return undefined;
	const found: TenantConfig = {
		store: pg(tenant.database),
		security: { payments: { apiKey: tenant.paymentsKey } }
	};
	return found;
};

export const identify = async ({ hostname }: TenantRequest, context: TenantContext) =>
	(await findOne(context, { hostname }))?.name ?? false;
```

```ts
// config/tenants.ts
import { defineTenants, type TenantsConfig } from 'appbee';
import { identify, resolve } from '../lib/tenant-lookup.js';

const config: TenantsConfig = { identify, resolve, recheckEvery: 30 };

export default defineTenants(config);
```

### Request types

| Type                                  | What it types                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| `Request`, `Response`, `NextFunction` | Express's, plus appbee's `context`, `currentUser`, `files`, `io` and `aware()` |
| `RequestHandler`                      | A handler, guard, policy or middleware                                         |
| `GetContext<T>`                       | `req.context` of a GET: `params`, `query` and the paging options               |
| `PostContext<T>`                      | Of a POST: `params` and `data`                                                 |
| `PutContext<T>`                       | Of a PUT or PATCH: `params`, `query` and `data`                                |
| `DeleteContext<T>`                    | Of a DELETE: `params` and `query`                                              |
| `Context<T>`                          | Any of the four; the type of `req.context`                                     |
| `PreCreate`                           | The function `definePreCreate` takes                                           |
| `MultiPartFile`                       | An uploaded file (see [Uploaded files](#uploaded-files))                       |
| `RouteMethods`                        | What `Route()` gives: `get`, `post`, `put`, `patch`, `destroy`...              |
| `HTTP_METHODS`                        | `'get' \| 'post' \| 'put' \| 'patch' \| 'delete' \| 'head' \| 'options'`       |
| `Params<T>`                           | An object with any keys, and values of type `T` (`any` when left out)          |

`req.context` is a union, so narrow it to the method's own type to read `data` or `query`. The types
describe the request; they don't check it. Below, the model's schema declares `ownerId`. Guards, pre-create routines and whole sets of routes can then
be shared between modules:

```ts
// lib/routes.ts
import {
	StatusCodes,
	type Context,
	type DeleteContext,
	type GetContext,
	type HTTP_METHODS,
	type Params,
	type PreCreate,
	type PutContext,
	type Request,
	type RequestHandler,
	type RouteMethods
} from 'appbee';

/** A guard made from its options: put('/:id', requireRole('admin', 'editor')) */
export const requireRole =
	(...roles: string[]): RequestHandler =>
	(req, res, next) => {
		if (!roles.includes(req.currentUser?.role)) {
			return res.status(StatusCodes.FORBIDDEN).json({ error: 'You may not do that.' });
		}
		next?.();
	};

/** Limits a default get, put, patch or destroy to the caller's own records. */
export const ownOnly: RequestHandler = (req, res, next) => {
	if (!req.currentUser) {
		return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Please sign in.' });
	}
	const context = req.context as GetContext | PutContext | DeleteContext;
	context.query = { ...context.query, ownerId: req.currentUser.id };
	next?.();
};

/** Fields for new records: post('/', definePreCreate(stamp)) */
export const stamp: PreCreate = (req: Request): Params => ({ ownerId: req.currentUser?.id });

/** Declares a read-only set of routes: readOnly(Route('Plans', '/plans')) */
export const readOnly = ({ get }: RouteMethods) => get('/:id?');

const WRITES: HTTP_METHODS[] = ['post', 'put', 'patch', 'delete'];
export const isWrite = ({ method }: Request) =>
	WRITES.includes(method.toLowerCase() as HTTP_METHODS);

/** The tenant and route parameters are in every kind of context. */
export const describe = ({ tenant, params }: Context) => `${tenant ?? 'core'} ${params.id ?? '-'}`;
```

```ts
// modules/documents/controller.ts
import { Route, definePreCreate } from 'appbee';
import { ownOnly, requireRole, stamp } from '../../lib/routes.js';

const { get, post, put, destroy } = Route('Documents', '/documents');

get('/:id?', ownOnly);
post('/', definePreCreate(stamp));
put('/:id', ownOnly);
destroy('/:id', requireRole('admin'));
```

### Model types

| Type                                | What it types                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| `Infer<typeof schema>`              | One record (see [Record types](#record-types-with-infer))                            |
| `Model<T>`                          | What `defineModel` takes, with `T` the schema's type                                 |
| `AppModel`                          | A model ready to use: `model.Posts(req)`                                             |
| `GetModel`                          | The function that gives one: `model.Posts`                                           |
| `DBAware`                           | What that function takes: `{ source? }`, such as a request                           |
| `Source`, `DataSource`              | A connection, and connections by name                                                |
| `FindOptions<T>`, `FindData<T>`     | What `find` takes and gives                                                          |
| `CreateOptions<T>`, `CreateData<T>` | The same for `create`                                                                |
| `UpdateOptions`, `UpdateData<T>`    | The same for `update`: `SqlUpdateOptions` or `MongoUpdateOptions`                    |
| `DeleteOptions<T>`, `DeleteData<T>` | The same for `destroy`                                                               |
| `MongoUpdateType`                   | `'$set' \| '$inc' \| '$unset' \| '$setOnInsert' \| '$currentDate'`                   |
| `Result`                            | What `utils.raa` gives: `{ data?, error?, status?, recordCount? }`                   |
| `SqlPipeline`, `MongoPipeline`      | A model's `pipeline` (see [Pipelines](#pipelines))                                   |
| `ResolveData<T>`, `IncludeMap`      | What `resolveResult` takes (see [Loading related records](#loading-related-records)) |
| `RequestAware`, `AfterData<T>`      | What a hook takes (see [Hooks after a write](#hooks-after-a-write))                  |
| `PubData<T>`                        | What `publishCreate` and the others take: a record or a list                         |

`find`, `create`, `update` and `destroy` take the type of their result, so `data` isn't `any`. Give the
record's type for a unique key, and a list for any other filter:

```ts
// lib/posts.ts
import { appState, type DBAware, type FindData, type FindOptions, type Infer } from 'appbee';
import type { schema } from '../modules/posts/model.js';

export type Post = Infer<typeof schema>;

export const latestPosts = (
	req: DBAware,
	options: FindOptions<Post> = {}
): Promise<FindData<Post[]>> => {
	const { model } = appState();
	return model.Posts(req).find<Post[]>({
		limit: 10,
		orderBy: 'id',
		orderDirection: 'desc',
		...options
	});
};

export const findPost = async (req: DBAware, id: number): Promise<Post | undefined> => {
	const { model } = appState();
	const { data, error } = await model.Posts(req).find<Post>({ query: { id } });
	if (error) throw new Error(error);
	return data;
};
```

Helpers that work with any model take an `AppModel`, or a `GetModel` when they pick the connection:

```ts
// lib/model-helpers.ts
import {
	utils,
	type AppModel,
	type CreateData,
	type CreateOptions,
	type DeleteData,
	type DeleteOptions,
	type GetModel,
	type MongoUpdateOptions,
	type MongoUpdateType,
	type Params,
	type PubData,
	type RequestAware,
	type Result,
	type Source,
	type SqlUpdateOptions,
	type UpdateData
} from 'appbee';

/** Creates a record, or gives the one that already has these unique values. */
export const findOrCreate = async <T>(
	Model: AppModel,
	key: Partial<T>,
	{ data }: CreateOptions<T>
): Promise<CreateData<T>> => {
	const existing = await Model.find<T>({ query: key });
	return existing.error || existing.data ? existing : Model.create<T>({ data });
};

/** Inserts or updates one row (SQL). */
export const save = <T>(Model: AppModel, query: Params, data: Params): Promise<UpdateData<T>> => {
	const options: SqlUpdateOptions = { query, data, upsert: true };
	return Model.update<T>(options);
};

/** Adds to a number without reading it first (MongoDB): change(Notes, { id }, '$inc', { views: 1 }) */
export const change = <T>(Model: AppModel, query: Params, how: MongoUpdateType, values: Params) => {
	const options: MongoUpdateOptions = { query, [how]: values };
	return Model.update<T>(options);
};

/** Deletes, and counts what is gone. No match is 0 here, not an error. */
export const remove = async <T>(Model: AppModel, options: DeleteOptions<T>): Promise<number> => {
	const { data, error, status }: DeleteData<T | T[]> = await Model.destroy<T | T[]>(options);
	if (error && status !== 404) throw new Error(error);
	return utils.asArray(data).length;
};

/** Copies a table from one connection to another: copy(model.Posts, core, archive) */
export const copy = async (getModel: GetModel, from: Source, to: Source): Promise<Result> => {
	const { data, error } = await getModel({ source: from }).find<Params[]>({ limit: 0 });
	if (error || !data?.length) return { error, recordCount: 0 };
	const created = await getModel({ source: to }).create({ data });
	return { error: created.error, recordCount: created.error ? 0 : data.length };
};

/** Announces a change your own handler made: announce(Posts, req.aware(), data) */
export const announce = (Model: AppModel, req: RequestAware, data?: PubData) => {
	if (data) Model.publishUpdate(req, data);
};
```

`Model` types a part that several models share:

```ts
// lib/model-defaults.ts: defineModel<typeof schema>({ ...keyed, schema })
import type { Model } from 'appbee';

export const keyed: Partial<Model> = {
	insertKey: 'id',
	uniqueKeys: ['id'],
	excludes: ['deletedBy'],
	orderBy: 'id',
	orderDirection: 'DESC'
};
```

### Loader and pager types

`LoaderJob` is one entry of the loader's `pipeline`, and `DataLoaderOptions` is all it takes.
`DataPagerOptions` is what the pager takes. `DataLoader` and `DataPager` are the types of
`utils.useDataLoader` and `utils.useDataPager` themselves:

```ts
// lib/loading.ts
import {
	appState,
	utils,
	type AppModel,
	type DataLoader,
	type DataLoaderOptions,
	type DataPager,
	type DataPagerOptions,
	type DBAware,
	type LoaderJob
} from 'appbee';

/** The author of any record with an authorId, for several models' pipelines. */
export const withAuthor = (aware: DBAware): LoaderJob => ({
	model: appState().model.Users(aware),
	from: 'authorId',
	to: 'id',
	includes: 'name,avatar',
	map: 'name=>authorName'
});

export const loadAuthors = <T>(
	input: T[],
	aware: DBAware,
	use: DataLoader = utils.useDataLoader
) => {
	const options: DataLoaderOptions<T> = { name: 'authors', input, pipeline: [withAuthor(aware)] };
	return use<T>()(options);
};

/** Runs work on every page, and resolves after the last. */
export const eachPage = <T>(
	model: AppModel,
	work: (page: T[]) => Promise<void>,
	params: DataPagerOptions<T>['params'] = {},
	usePager: DataPager = utils.useDataPager
) =>
	new Promise<void>((resolve, reject) => {
		const { start } = usePager<T>({
			model,
			params,
			onError: (error) => reject(new Error(error)),
			onPage: (page, next) => {
				work(page).then(() => (next ? next() : resolve()), reject);
			}
		});
		start();
	});
```

```ts
await eachPage<{ email: string }>(model.Users({}), async (users) => {
	for (const { email } of users) await sendMail(email);
});
```

### Worker, queue and bus types

| Type                           | What it types                                                            |
| ------------------------------ | ------------------------------------------------------------------------ |
| `AppState`, `WorkerState`      | What `appState()` and `workerState()` give                               |
| `Resource`                     | One entry of `env.resources`: `{ id, name, value }`                      |
| `WorkerApp`                    | The function `work` calls once it is connected                           |
| `Job<T>`                       | A function in `jobs/` (see [Jobs](#jobs))                                |
| `BeeQueueType`                 | What `useQueue` and `useWorker` give: `addJob`, `processJob` and `on`    |
| `JobEvent`                     | `'completed' \| 'failed'`                                                |
| `JobEventData`                 | What each event carries, by its name                                     |
| `JobEventHandler`              | The function `on` takes                                                  |
| `EventBusType`, `EventHandler` | What `useBus` gives, and the function its `on` and `once` take           |
| `CronConfig`                   | What `defineCron` and `add` take                                         |
| `CronMaster`, `AddCronReturn`  | `utils.useCronMaster`, and what its `add` gives: a function that cancels |

```ts
// lib/worker-parts.ts: a worker in pieces you can test one by one
import {
	log,
	utils,
	workerState,
	type AddCronReturn,
	type AppState,
	type BeeQueueType,
	type CronConfig,
	type CronMaster,
	type EventBusType,
	type EventHandler,
	type JobEvent,
	type JobEventData,
	type JobEventHandler,
	type Resource,
	type WorkerApp,
	type WorkerState
} from 'appbee';

/** Logs how a queue's jobs end: watch(useQueue('mail'), 'mail') */
export const watch = (queue: BeeQueueType, name: string) => {
	const report: JobEventHandler = (event) => {
		if ('failedReason' in event) log.warn(`${name} ${event.jobId}: ${event.failedReason}`);
		else log.info(`${name} ${event.jobId}: done`);
	};
	const events: JobEvent[] = ['completed', 'failed'];
	for (const event of events) queue.on(event, report);
};

export const reasonOf = ({ failedReason }: JobEventData['failed']) => failedReason;

/** Listens to several events, and gives one function that stops them all. */
export const listen = (bus: EventBusType, handlers: Record<string, EventHandler>) => {
	const stops = Object.entries(handlers).map(([event, handler]) => bus.on(event, handler));
	return () => stops.forEach((stop) => stop());
};

/** A schedule in the shop's time zone, running from the start. */
export const daily = (key: string, hour: number, task: CronConfig['task']): CronConfig => ({
	key,
	name: key,
	schedule: `0 ${hour} * * *`,
	timeZone: 'Africa/Lagos',
	enabled: true,
	immediate: false,
	task
});

export const schedule = (crons: CronConfig[], master: CronMaster = utils.useCronMaster) => {
	const cancels: AddCronReturn[] = crons.map((cron) => master.add(cron));
	return () => cancels.forEach((cancel) => cancel?.()); // undefined for an invalid schedule
};

/** Works on the server and in the worker: folders(appState()), folders(workerState()) */
export const folders = ({ env }: Pick<AppState, 'env'> | Pick<WorkerState, 'env'>) => [
	env.UPLOAD_DIR,
	env.TEMPLATE_DIR
];

export const resourceNames = (resources: Resource[]) => resources.map(({ name }) => name);

/** work(import.meta.dirname, startWorker) */
export const startWorker: WorkerApp = () => {
	const { useQueue, useBus } = workerState();
	watch(useQueue('mail'), 'mail');
	listen(useBus(), { 'shop:prices-imported': ({ count }) => log.info(`${count} prices`) });
	schedule([daily('nightly-report', 2, () => log.info('Building the report'))]);
};
```

### Security types

`Token`, `Hash` and `Encrypt` are what `utils.useToken()`, `utils.useHash()` and `utils.useEncrypt()`
resolve to. Take them as parameters to test code without a running app, and use `SecurityCore` for the
settings appbee reads from `core`:

```ts
// lib/accounts.ts
import { utils, type Encrypt, type Hash, type SecurityCore, type Token } from 'appbee';

type Account = { id: number; role: string; password: string };

/** The token for a right password, or undefined. */
export const signIn = async (
	account: Account | undefined,
	password: string,
	hash: Pick<Hash, 'verify'>,
	token: Pick<Token, 'sign'>
) => {
	if (!account || !(await hash.verify(password, account.password))) return undefined;
	return token.sign({ id: account.id, role: account.role });
};

export const signInHere = async (account: Account | undefined, password: string) =>
	signIn(account, password, await utils.useHash(), await utils.useToken());

/** Encrypts the named fields of a record before it is stored. */
export const seal = async <T extends object>(
	{ encrypt }: Pick<Encrypt, 'encrypt'>,
	record: T,
	fields: (keyof T)[]
): Promise<T> => {
	const sealed = { ...record };
	for (const field of fields) {
		sealed[field] = (await encrypt(`${record[field]}`)) as T[keyof T];
	}
	return sealed;
};

/** defineSecret({ core: { ...secrets(process.env), payments: { ... } } }) */
export const secrets = (env: NodeJS.ProcessEnv): SecurityCore => {
	if (!env.APP_SECRET) throw new Error('Set APP_SECRET.');
	return {
		tokenSecret: env.APP_SECRET,
		encryptionKey: env.APP_ENCRYPTION_KEY,
		tokenExpiresIn: '2h'
	};
};
```

```ts
// lib/accounts.test.ts
import { expect, it } from 'vitest';
import { signIn } from './accounts.js';

const ann = { id: 1, role: 'admin', password: 'hashed' };
const token = { sign: async ({ id }: Record<string, unknown>) => `token-${id}` };

it('signs in with the right password only', async () => {
	expect(await signIn(ann, 'right', { verify: async () => true }, token)).toBe('token-1');
	expect(await signIn(ann, 'wrong', { verify: async () => false }, token)).toBeUndefined();
});
```

### Migration types

`Migration<T>` is a file in `migrations/`, `MigrateOptions` is what `migrate` takes, `MigrationResult` is
what it gives for one database, and `MigrationFailure` is one entry of a `MigrationError`'s `failures`:

```ts
// lib/migrate-all.ts
import {
	migrate,
	MigrationError,
	type MigrateOptions,
	type Migration,
	type MigrationFailure,
	type MigrationResult
} from 'appbee';
import type { Knex } from 'knex';

const line = ({ store, ran, pending }: MigrationResult) =>
	`${store}: ${ran.length} ran, ${pending.length} pending`;
const problem = ({ store, error }: MigrationFailure) => `${store}: failed, ${error}`;

/** One line for each database, whether it succeeded or failed. */
export const report = async (base: string, options: MigrateOptions = {}): Promise<string[]> => {
	try {
		return (await migrate(base, options)).map(line);
	} catch (error) {
		if (!(error instanceof MigrationError)) throw error;
		return [...error.results.map(line), ...error.failures.map(problem)];
	}
};

/** A migration made from its parts: export default addIndex('posts', 'authorId') */
export const addIndex = (table: string, column: string): Migration<Knex> => ({
	up: (db) => db.schema.alterTable(table, (t) => void t.index([column])),
	down: (db) => db.schema.alterTable(table, (t) => void t.dropIndex([column]))
});
```

### Logging, upload and helper types

| Type                        | What it types                                                    |
| --------------------------- | ---------------------------------------------------------------- |
| `Logger`, `LogLevel`        | What `setLogger` and `setLogLevel` take                          |
| `MediaOptions`              | What `use.media` takes (see [Uploads to S3](#uploads-to-s3))     |
| `MediaRule`, `MediaContext` | One rule, and what `authorize` gives: `{ keyPrefix? }`           |
| `MediaRoutes`               | What `use.media` gives: a function that takes the route's `post` |
| `Use`, `Utils`              | The `use` and `utils` objects                                    |

```ts
// lib/uploads.ts: the same upload rules for several modules
import {
	DEFAULT_MEDIA_RULES,
	use,
	type MediaContext,
	type MediaOptions,
	type MediaRoutes,
	type MediaRule,
	type Request
} from 'appbee';

const audio: MediaRule = { category: 'audio', mimeTypes: ['audio/*'], maxSize: 100 * 1024 * 1024 };

const ownFolder = (req: Request): MediaContext | false =>
	req.currentUser ? { keyPrefix: `users/${req.currentUser.id}/` } : false;

/** uploads()(post), or uploads({ bucket: 'other' })(post) */
export const uploads = (options: Partial<MediaOptions> = {}): MediaRoutes =>
	use.media({
		bucket: 'shop-uploads',
		rules: [...DEFAULT_MEDIA_RULES, audio],
		authorize: ownFolder,
		...options
	});
```

```ts
// lib/logging.ts
import {
	log,
	setLogger,
	setLogLevel,
	type Logger,
	type LogLevel,
	type Use,
	type Utils
} from 'appbee';

const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error', 'silent'];

/** Sets the level from a string, such as a command's option, if it is one. */
export const chooseLevel = (level: string) => {
	if (!LEVELS.includes(level as LogLevel)) return log.warn(`No such level: ${level}`);
	setLogLevel(level as LogLevel);
};

/** Keeps messages in a list, for a test to read. */
export const captureLogs = () => {
	const lines: string[] = [];
	const keep = (...args: unknown[]) => void lines.push(args.join(' '));
	const logger: Logger = { debug: keep, info: keep, warn: keep, error: keep };
	setLogger(logger);
	return { lines, stop: () => setLogger(console) };
};

/** Only the parts of use and utils a function needs, so a test can give its own. */
export type Tools = Pick<Utils, 'useFetch' | 'raa'> & Pick<Use, 'schema'>;
```

### Types appbee uses itself

These describe appbee's own insides. They are exported so that your editor can show them, and your code
doesn't need them:

| Type                                       | What it types                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `Components`, `Modules`                    | Everything loaded from the app's folders                               |
| `RouteMap`, `RouteConfig`                  | The routes the controllers declared                                    |
| `IORoutes`, `IORequest`, `IOSocketRequest` | Those routes on the socket, and a message to one                       |
| `ModelFactory`                             | What models are built with                                             |
| `DB`, `DbFinalizer`, `ToObjectId`          | Steps of a query: the database handle, its last options, id conversion |
| `CronJob`                                  | A schedule the cron master holds                                       |
| `BeeQConfig`, `EventBusOptions`            | Settings of queues, and of the bus                                     |

## Development

```sh
pnpm install
pnpm test                    # unit tests
pnpm run test:integration    # SQLite, PostgreSQL, MySQL, MongoDB and Redis (needs Docker)
pnpm run test:integration:down
pnpm run lint                # Prettier, ESLint and the docs page check; lint:fix fixes what it can
pnpm run build               # builds dist/ with svelte-package
```

The docs site keeps a folder per release in `src/doc-versions/`; the newest is generated from this
README. See [RELEASING.md](RELEASING.md#docs-versions) for starting the docs of a new version.

The model tests run against every database; the Redis tests cover the bus, queues, captchas, the
Socket.IO adapter and the Redis store. Limit them with `APPBEE_IT_STORES`, for example
`APPBEE_IT_STORES=sqlite,pg pnpm run test:integration` or `APPBEE_IT_STORES=redis`. SQLite runs in
memory and needs no Docker.

## License

[MIT](LICENSE)
