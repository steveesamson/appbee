<svelte:head>

<title>appbee docs</title>
<meta property="og:type" content="website" />
<meta property="og:title" content="appbee docs" />
<meta
	name="description"
	content="A TypeScript framework for REST and Socket.IO APIs on Express, with MongoDB and SQL models."
/>
</svelte:head>

<!-- Generated from README.md by `pnpm docs:sync`. Edit README.md instead. -->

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
- **Security helpers**: JWT tokens (HS256), scrypt password hashes, captchas, policies and
  multi-tenancy.

Requires Node.js 20.19 or later.

## Installation

```sh
npm install appbee
```

Install the drivers for the stores you use:

| Store      | Package    |
| ---------- | ---------- |
| MongoDB    | `mongodb`  |
| PostgreSQL | `pg`       |
| MySQL      | `mysql2`   |
| SQLite     | `sqlite3`  |
| SQL Server | `tedious`  |
| Oracle     | `oracledb` |
| Redis bus  | `redis`    |

## Application layout

```
my-app/
  config/
    application.ts   defineApp: name, port, host, CORS origins, limits
    store.ts         defineStore: named database connections ("core" is the default)
    security.ts      defineSecret: the token secret (at least 32 random characters)
    policy.ts        definePolicy: which policies guard which routes
    bus.ts           defineBus: Redis, for queues and scaled sockets (optional)
    view.ts          defineView: static files directory (optional)
  modules/
    users/
      model.ts       defineModel: schema, store, keys, search paths, excludes
      controller.ts  Route("Users", "/users") and its handlers
  policies/          request guards referenced from config/policy.ts
  crons/  jobs/  middlewares/  plugins/
```

```ts
// index.ts
import { serve } from 'appbee';

await serve(import.meta.dirname);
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

Use a model from a handler through `appState().model.Users(req)`:

```ts
const Users = appState().model.Users(req);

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
  selects columns (the key is always included).
- **update** returns the updated records, or 404 when nothing matches. With `upsert: true` a
  filter that matches nothing inserts a new record. MongoDB models also take `$set`, `$inc`,
  `$unset`, `$setOnInsert` and `$currentDate`; SQL models take values in `data` only.
- **destroy** returns the deleted records, or 404 when nothing matches.
- **pipeline** customises every find: a MongoDB model returns extra aggregation stages, a SQL model
  receives the knex query builder (`pipeline(q) { q.join(...) }`).

## Routes

```ts
// modules/users/controller.ts
import { Route, StatusCodes } from 'appbee';

const { get, post, put, destroy } = Route('Users', '/users');

get('/:id?'); // default handler: guarded, paged find
post('/'); // default handler: validated create
put('/:id'); // default handler: update by key
destroy('/:id'); // default handler: delete by key, returns the deleted record

get('/stats', async (req, res) => {
	res.status(StatusCodes.OK).json({ data: { ok: true } });
});
```

Errors are answered as `{ error }` with a real HTTP status code.

## Configuration notes

- `allowedOrigins` in `config/application.ts` enables CORS (`["https://app.example.com"]` or `"*"`);
  without it browsers on other origins cannot call the API.
- `security.secret` shorter than 32 characters stops the server in production.
- Single-tenant broadcasts reach only sockets that connected with a valid token, unless
  `publicBroadcasts: true`.
- Set `APPBEE_LOG_LEVEL` (`debug`, `info`, `warn`, `error`, `silent`) or call `setLogger` to route
  logs elsewhere.
- Call `close()` (server) or `closeWorker()` to shut down and release connections.

## Development

```sh
pnpm install
pnpm test                    # unit tests
pnpm run test:integration    # model tests against SQLite, PostgreSQL, MySQL and MongoDB (needs Docker)
pnpm run test:integration:down
pnpm run lint
pnpm run build               # builds dist/ with svelte-package
```

Limit the integration stores with `APPBEE_IT_STORES`, for example
`APPBEE_IT_STORES=sqlite,pg pnpm run test:integration`. SQLite runs in memory and needs no Docker.

## License

[MIT](https://github.com/steveesamson/appbee/blob/main/LICENSE)
