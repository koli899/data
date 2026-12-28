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
4. Run `tests/adapter-suite.ts` against it. The suite is the contract: paging, sorting, filters, exact values, limits, cancellation and refusal to write in read mode.

The remaining engine-specific code outside the adapter is SQL text handling (`src/shared/sql.ts`, `src/shared/ddl.ts`) and completion (`src/features/sql/completion.ts`), which assume PostgreSQL's dialect. MongoDB also needs a different query editor, because it doesn't use SQL.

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
| One user's session settings affecting another | Every session ends with `ROLLBACK` and `DISCARD ALL` |
| Attacks through the page | A strict content security policy with a nonce for each request. The editor and layout worker are served from Quarry, not a CDN |

Known limits: `prefer` and `require` SSL modes encrypt the connection but don't check who is at the other end; choose Verify for that. Without `QUARRY_TRUST_PROXY`, everyone shares one sign-in rate limit, because Quarry can't tell visitors apart.

## Staying fast on large databases

- **Rows:** pages are fetched from the server. In the default order, the next page continues from the last key, so it costs the same at any depth. With a custom sort, or when you jump to a page number, PostgreSQL has to skip rows, which gets slower the further you go.
- **Counts:** large tables show PostgreSQL's estimate, marked "about". Filtered counts are exact when they finish in time.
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
