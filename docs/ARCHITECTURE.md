# Architecture

Quarry is one Next.js app. The browser talks only to Quarry's API, and the API talks to databases. Credentials never travel back to the browser.

```mermaid
flowchart LR
  B[Browser] -->|JSON, session cookie| R[API routes]
  R --> S[Services]
  S --> O[(Quarry's SQLite:<br/>accounts, encrypted connections,<br/>history, audit log)]
  S --> A[Adapter]
  A -->|address checked first| D[(Your database)]
  A --> W[Sample database<br/>in a worker thread]
```

## Where things live

| Folder | Contents |
|---|---|
| `src/app` | Pages and API routes. Both are thin and hand over to the folders below |
| `src/features` | One folder per page: its components, state and layout logic |
| `src/components` | Shared interface parts: `ui` (buttons, menus), `grid` (the data grid), `shell` (navigation), `db` (database-specific glyphs and gates) |
| `src/shared` | Types, validation and pure functions used on both sides |
| `src/server` | Everything that must stay on the server. Files import `server-only`, so using one in the browser breaks the build |
| `src/stores` | Interface preferences kept in the browser. No credentials or rows |
| `sample` | The sample database's schema and data, and the worker that runs it |
| `drizzle` | Migrations for Quarry's own database, applied when the server first uses it |

## How a request runs

1. `authed()` in `src/server/http/handler.ts` wraps every data route. It rejects cross-site requests, finds the session, applies the rate limit and validates the body.
2. The route calls a service. Services load a connection only through `ownedConnection()`, which treats someone else's connection as missing.
3. The service asks for the connection's adapter. Adapters are kept open and closed after 5 idle minutes.
4. The adapter runs SQL through an executor, which is either a network pool or the sample worker.
5. Errors become an `AppError` with a code and a sentence that is safe to show. Anything unexpected is logged on the server and returned as a general message.

## The snapshot

Quarry reads a database's structure once into a `DatabaseSnapshot` (`src/shared/metadata.ts`): tables, columns, keys, indexes and view dependencies. The sidebar, search, diagram, designer and SQL completion all work from this one object, so they always agree. It's cached on the server until someone refreshes it or runs a statement that changes the structure through Quarry.

## Adding an engine

1. Create `src/server/adapters/<engine>` and implement `DatabaseAdapter` from `src/server/adapters/types.ts`.
2. Add one line to `src/server/adapters/registry.ts`.
3. Set `available: true` for the engine in `src/shared/engines.ts`. Until then the form shows it as Planned.
4. Run `tests/adapter-suite.ts` against it. The suite is the contract: paging, sorting, filters, exact values, limits, cancellation and refusal to write in read mode. Servers that speak MySQL's SQL also run `tests/mysql-suite.ts`.

Outside the adapter, the code that differs between engines takes a `Dialect` (`src/shared/sql.ts`), which is `postgres` or `mysql`. It covers splitting and classifying scripts, quoting, chart queries (`src/shared/chart.ts`, `src/shared/chart-mysql.ts`), the schema designer (`src/shared/design.ts`) and completion (`src/features/sql/completion.ts`). An engine that speaks another kind of SQL needs a new dialect in each of those. MongoDB also needs a different query editor, because it doesn't use SQL.

### How MySQL differs from PostgreSQL

- **Schemas:** a schema is a database. The snapshot holds the connected database and any other one that a foreign key or view reaches from it. The rest are listed as siblings.
- **Reading only:** the session sets `transaction_read_only` and each statement runs in `START TRANSACTION READ ONLY`.
- **Stopping a query:** MySQL's own time limit only covers `SELECT`, so the executor also keeps a timer and sends `KILL QUERY` from a second connection.
- **Large results:** there is no cursor to read through, so `sql_select_limit` and the row limit stop the server early.
- **Table definitions:** they come from `SHOW CREATE TABLE`. For PostgreSQL they are rebuilt from the snapshot (`src/shared/ddl.ts`).
- **Versions:** MySQL 8.0.16 is the oldest that works. Older servers and TiDB are refused with a message that says so. The tests have run against 8.0.16, 8.0.19, 8.4 and 9.7. To try another server that holds the sample data, set `MYSQL_TEST_PORT`.
- **View dependencies:** early 8.0 releases hide them from ordinary users, so there they are read from `SHOW CREATE VIEW`.

### How MariaDB differs from MySQL

One adapter serves both, and they share the `mysql` dialect. `flavor.ts` holds how each server is set up, and `introspect.ts` branches where the catalogs differ.

- **Telling them apart:** the first query of a pool asks for the version. When the server is the other one, the report has the state `wrong_engine` and names the real one, so the form can offer to switch.
- **Time limit:** MariaDB counts in seconds (`max_statement_time`) and applies it to every statement.
- **Foreign key rules:** MariaDB hides `ON DELETE` and `ON UPDATE` from users who may only `SELECT`. For them the rules are read from `SHOW CREATE TABLE`, one table at a time, for at most 15 seconds. After that the remaining keys show `RESTRICT`, the default.
- **JSON:** it's `LONGTEXT` with a `json_valid` check named after the column. Quarry shows the type as `json` and leaves out that check.
- **Views:** the tables they read come from the text in `information_schema.views`, because there is no list of them.
- **Not shown:** sequences, and older versions of rows in system-versioned tables. Both can be queried in the SQL Playground.
- **SQL modes:** `ORACLE` and its relatives change how quotes work, so a session switches them off. Statements that need them won't run in Quarry.
- **Signing in:** passwords work. The `ed25519`, `parsec`, PAM and socket methods don't.
- **Versions:** 10.5 is the oldest that works. The tests have run against 10.5.4, 10.11, 11.8 and 12.3. To try another server, set `MARIADB_TEST_PORT`.

## Security

| Risk | What Quarry does |
|---|---|
| Stolen data directory | Passwords are encrypted with AES-256-GCM. The connection's id is part of the encryption, so a value copied to another row can't be decrypted. The key lives outside the database |
| Credentials reaching the browser | `ConnectionDto` has no password field. Saved history masks passwords found in SQL |
| Using Quarry to probe a network | The host is resolved once, every address is checked, and Quarry dials the address it checked. Link-local and cloud metadata addresses are always refused; private ones are refused in production unless allowed |
| Redirecting a stored password | Changing a connection's host or port requires the password again |
| Unwanted writes | Read-only transactions by default. Writes need the connection's setting and a confirmation, and are recorded in the audit log |
| SQL injection | Values are always parameters, and names are checked against the snapshot and quoted. The driver accepts one statement at a time |
| Runaway queries | Time limits on every statement, row limits on results, four connections per pool, and real cancellation on the database server |
| One user's session settings affecting another | Every session ends with `ROLLBACK`, then `DISCARD ALL` in PostgreSQL or a connection reset in MySQL and MariaDB |
| Attacks through the page | A strict content security policy with a nonce for each request. The editor and layout worker are served from Quarry, not a CDN |

Known limits: `prefer` and `require` SSL modes encrypt the connection but don't check who is at the other end; choose Verify for that. Without `QUARRY_TRUST_PROXY`, everyone shares one sign-in rate limit, because Quarry can't tell visitors apart.

## Staying fast on large databases

- **Rows:** pages are fetched from the server. In the default order, the next page continues from the last key, so it costs the same at any depth. With a custom sort, or when you jump to a page number, the database has to skip rows, which gets slower the further you go.
- **Counts:** large tables show the database's own estimate, marked "about". Filtered counts are exact when they finish in time.
- **Long values:** cells are cut to 1,000 characters in the grid. The full value loads when you open the row.
- **Export:** rows are streamed through a cursor, so an export doesn't have to fit in memory.
- **Diagrams:** layout runs in a worker. Above 60 tables, related tables are grouped into clusters and only relationships inside a cluster get routed lines.
- **3D and the SQL editor:** both load only when opened.

## Main choices

| Choice | Reason |
|---|---|
| `pg` rather than an ORM for connected databases | Quarry has to work with tables it has never seen and show values exactly as stored. An ORM would convert numbers and dates |
| SQLite with Drizzle for Quarry's own data | One file and no extra service to run |
| PGlite for the sample database | It is real PostgreSQL, so the sample uses the same adapter and queries as a network connection instead of made-up responses |
| ELK for diagram layout | It routes lines between specific columns and handles groups |
| Server state in TanStack Query, preferences in Zustand, location in the URL | Each kind of state has one home, and a copied link opens the same view |
