# Architecture

UseQuery is one Next.js app. The browser talks to UseQuery's API, and the API talks to databases. Credentials never travel back to the browser. Databases on the user's own computer take [another way](#local-databases) that leaves the server out.

```mermaid
flowchart LR
  B[Browser] -->|JSON, session cookie| R[API routes]
  R --> S[Services]
  S --> O[(UseQuery's SQLite:<br/>accounts, encrypted connections,<br/>history, audit log)]
  S --> A[Adapter]
  A -->|address checked first| D[(Your database)]
  A --> W[Sample database<br/>in a worker thread]
  A -->|path checked first| P[Helper process] --> F[(SQLite file)]
```

## Where things live

| Folder | Contents |
|---|---|
| `src/app` | Pages and API routes. Both are thin and hand over to the folders below |
| `src/features` | One folder per page: its components, state and layout logic |
| `src/components` | Shared interface parts: `ui` (buttons, menus), `grid` (the data grid), `shell` (navigation), `db` (database-specific glyphs and gates) |
| `src/shared` | Types, validation and pure functions used on both sides |
| `src/server` | Everything that must stay on the server. Files import `server-only`, so using one in the browser breaks the build |
| `src/local` | Programs that open databases outside the server: the helper, and the worker that holds a dropped backup. They're built by `scripts/build-local.mjs` and `scripts/build-downloads.mjs`, not by Next.js |
| `starters` | Small programs that start the helper from Python, Java, C#, Go, Rust, PHP and Ruby. `scripts/build-local.mjs` copies them to where the page's commands find them |
| `src/lib/local` | The browser's side of those: where requests go, and what is kept in the browser |
| `helper` | What the helper's npm package contains, besides the program itself |
| `src/stores` | Interface preferences kept in the browser. No credentials or rows |
| `sample` | The sample database's schema and data for each engine, and the worker that runs the built-in one |
| `drizzle` | Migrations for UseQuery's own database, applied when the server first uses it |

## The documentation

The pages under `/docs` are for people who use or host UseQuery. They live in `src/features/docs`:

| File | What it holds |
|---|---|
| `pages.ts` | Every page in reading order, and which page leads to which. The sidebar, the map on the front page and the previous and next links come from this list |
| `content` | What each page says, by the same name. A page without words doesn't compile |
| `parts.tsx` | The building blocks: steps, tables, notes, code to copy, and `Doc`, a link to another page |
| `figures` | The interactive drawings |
| `text.ts`, `search.ts` | Reading the words out of a page, and searching them. `/docs/search.json` is made from them when the app is built |

To add a page, add a line to `pages.ts` and a list of sections to `content`. Take numbers and names from `src/shared` where they exist, so that the text changes with the app. `tests/docs.test.ts` follows every link and checks the examples, the settings and the MongoDB methods against the code.

Pictures are screens of the sample database at 1360 by 850, or the New connection dialog on its own, in both themes. The commands on "Commands by language" come from `src/features/connections/starters.ts`, like the ones in the app.

## The name

The product is called UseQuery, and `src/shared/brand.ts` is where the interface gets that name from. It was called Quarry first, and some internal names still say so on purpose: the file `quarry.db`, the session cookie, what the browser keeps under `quarry-*`, and the logins of the test databases. Changing those would sign people out or lose what they saved. Settings are read as `USEQUERY_...` first and then under their old `QUARRY_...` names.

## How a request runs

1. `authed()` in `src/server/http/handler.ts` wraps every data route. It rejects cross-site requests, finds the session, applies the rate limit and validates the body.
2. The route calls a service. Services load a connection only through `ownedConnection()`, which treats someone else's connection as missing.
3. The service asks for the connection's adapter. Adapters are kept open and closed after 5 idle minutes.
4. The adapter runs queries through an executor, which is a network pool, the sample worker or a SQLite helper process.
5. Errors become an `AppError` with a code and a sentence that is safe to show. Anything unexpected is logged on the server and returned as a general message.

## The snapshot

UseQuery reads a database's structure once into a `DatabaseSnapshot` (`src/shared/metadata.ts`): tables, columns, keys, indexes and view dependencies. The sidebar, search, diagram, designer and completion all work from this one object, so they always agree. It's cached on the server until someone refreshes it or runs a statement that changes the structure through UseQuery.

## Local databases

A connection whose id starts with `local-` is known only to the browser that made it. There are three kinds:

```mermaid
flowchart LR
  B[Browser page] -->|connection id starts with local-| L[localRequest]
  B -->|every other request| Q[UseQuery's API]
  L -->|helper| H[usequery-connect<br/>on 127.0.0.1] --> D[(Live database)]
  L -->|copy| W[Web worker<br/>with PGlite] --> F[(Dropped backup)]
  L -->|structure| I[(IndexedDB)]
```

- **One switch.** Every page asks `api()` in `src/lib/api.ts`. It hands paths about local connections to `src/lib/local/router.ts`, which gives the same answers as the API. Pages only look at `ConnectionDto.local` where there is something different to say.
- **One implementation.** `LocalDatabase` (`src/local/database.ts`) runs the same adapters, request schemas and statement checks as the server. The helper and the worker both use it.
- **What is kept where.** Connections are in `localStorage`, without passwords. Copies, pasted structures, history and saved queries are in IndexedDB. Each belongs to one account.
- **The helper** (`src/local/helper`) holds passwords in memory. It's bundled into a single file, and UseQuery serves it as a package that `npx` can run from its address. It isn't on npm. Raise `HELPER_PROTOCOL` in `src/shared/local.ts` when an older helper would no longer understand the page.
- **The helper as a download** (`scripts/build-downloads.mjs`) is the same single file together with Node.js, for people who don't have it. `helper.json` lists the downloads, and the page offers them when there are any.
  - Windows gets one `.exe`, which Node.js puts together itself (`--build-sea`). Opened with a double click, it asks for the line from the page.
  - Mac and Linux get a shell script with a packed folder behind it, which unpacks into the user's cache folder the first time. The Node.js inside is exactly the one from nodejs.org. An Apple chip refuses a program that was changed after it was signed, and a single file would be a changed one.
  - The scripts carry Node.js 24, because 26 needs `libatomic`, which small Linux systems don't have. The `.exe` carries 26, because `--build-sea` is new there.
  - Every file from nodejs.org is compared with a checksum in the script. To move to a newer Node.js, change the version and the checksums together.
- **The starters** (`starters`) are for people who have another language but not Node.js. Each one is a single file without packages that gets the right download from the website, keeps it in the user's cache folder and runs it. They know nothing about databases, so the adapters and the checks that keep a database read-only exist once. `src/features/connections/starters.ts` has the command for each language, and `tests/starters.test.ts` runs those commands and holds them all to the same behaviour. To add a language, add a file, a command and an image for the test.
- **A copy** can do one thing at a time, and a query inside it can't be interrupted. To cancel one, the page ends the worker, and the next request opens the stored copy in a new one.
- **A pasted structure** comes from the same catalog queries as a snapshot (`src/shared/postgres-catalog.ts`), joined into one statement.

## Adding an engine

1. Create `src/server/adapters/<engine>` and implement `DatabaseAdapter` from `src/server/adapters/types.ts`.
2. Add one line to `src/server/adapters/registry.ts`.
3. Set `available: true` for the engine in `src/shared/engines.ts`. Until then the form shows it as Planned.
4. Run `tests/adapter-suite.ts` against it. The suite is the contract: paging, sorting, filters, exact values, limits, cancellation and refusal to write in read mode. Servers that speak MySQL's SQL run `tests/mysql-suite.ts` instead, and SQLite and MongoDB have two files each: `tests/sqlite.test.ts` and `tests/mongodb.test.ts`, with a `-safety` file next to them.

Outside the adapter, the code that differs between engines takes a `Dialect` (`src/shared/sql.ts`), which is `postgres`, `mysql`, `sqlite` or `mongo`. It covers splitting and classifying scripts, quoting, chart queries (`src/shared/chart.ts` and a `chart-*.ts` for each other dialect), the schema designer (`src/shared/design.ts`, `src/shared/design-mongo.ts`) and completion (`src/features/sql/completion.ts`, `completion-mongo.ts`). An engine that speaks another kind of SQL needs a new dialect in each of those.

The words on screen, such as table or collection, come from `src/shared/terms.ts`. Components read them with `useTerms()`.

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
- **JSON:** it's `LONGTEXT` with a `json_valid` check named after the column. UseQuery shows the type as `json` and leaves out that check.
- **Views:** the tables they read come from the text in `information_schema.views`, because there is no list of them.
- **Not shown:** sequences, and older versions of rows in system-versioned tables. Both can be queried in the SQL Playground.
- **SQL modes:** `ORACLE` and its relatives change how quotes work, so a session switches them off. Statements that need them won't run here.
- **Signing in:** passwords work. The `ed25519`, `parsec`, PAM and socket methods don't.
- **Versions:** 10.5 is the oldest that works. The tests have run against 10.5.4, 10.11, 11.8 and 12.3. To try another server, set `MARIADB_TEST_PORT`.

### How SQLite differs

There is no server. The database is a file on the machine UseQuery runs on, so opening one is about paths instead of addresses.

- **Which files open:** only those inside `USEQUERY_SQLITE_DIR`. `files.ts` follows every link first and checks where it ends, so neither `..` nor a link leads out. UseQuery's own database is refused wherever the folder is. The check runs again for each session.
- **A process of its own:** SQLite runs inside the program that uses it, and the driver can't interrupt a query. So `child.mjs` runs in a helper process, and a query that has to stop is ended by ending that process. It also means a damaged file can't take the app down. Helpers don't receive the encryption key. At most 12 run at a time, and idle ones end after a minute.
- **Reading only:** the file is opened read-only. That protects the file but not its surroundings, because `ATTACH` could open another file and `VACUUM INTO` could write one. The helper asks SQLite what a statement does and refuses those two, in write mode as well.
- **Writing:** each statement runs and is saved on its own. After a change that was cut off, the file is opened once more so SQLite can undo what was half done.
- **Types:** a declared type is only a hint. `introspect.ts` looks at 50 rows per table to find dates, JSON, and dates kept as seconds or milliseconds (`ColumnMeta.epoch`). `CHECK (status IN (...))` is read as a list of choices.
- **Definitions:** SQLite keeps the text of each `CREATE` statement, so tables, indexes and triggers are shown as they were written. `ddl.ts` reads constraint names, checks and the tables behind a view from that text.
- **Schema designer:** foreign keys are part of `CREATE TABLE`, because SQLite can't add one to an existing column. The designer says so before it writes any SQL.
- **Row counts:** there is no estimate to read, so rows are counted up to 200,000. Above that, the row numbers or the result of an earlier `ANALYZE` give an estimate.
- **Known limits:** searching ignores capitals only for the letters A to Z. A table of an extension that isn't built in, such as SpatiaLite, is listed without columns. Encrypted files don't open. While a long export reads a file that doesn't use write-ahead logging, other programs have to wait before they can write to it.

### How MongoDB differs

There is no SQL, no fixed structure and no foreign key. The snapshot has the same shape as for the other engines, but UseQuery has to work out more of it.

- **Queries:** the editor takes the MongoDB shell's way of writing. `src/shared/mongo/parse.ts` reads one statement into data and never evaluates it, so nothing in it can run code on the server. `classify.ts` lists the methods and commands that are known, and everything else is refused by name.
- **Reading only:** MongoDB has no read-only session, so this rests on that list. `$out` and `$merge` count as writes wherever they are in a pipeline. The server reads each statement again and doesn't rely on what the browser made of it.
- **Fields:** `introspect.ts` reads up to 500 random documents and the 20 newest of each collection (fewer random ones when documents are large), and the `$jsonSchema` rules. A field inside an object is a column with `nested: true` and a name such as `ship_to.city`. Reading stops at 5 levels and 600 fields, and after 30 seconds the remaining collections are listed with what their rules say.
- **Relationships:** ids from the sample are looked up in the collections they could belong to, and only what is found becomes a relationship. An id made by MongoDB is unique everywhere, so one hit is enough. For numbers and text, the field's name has to fit as well. `RelationMeta.found` says how many were checked and matched.
- **Several servers:** a replica set can be typed as a list, or found through DNS (`mongodb+srv`). UseQuery checks and dials those addresses only, asks each which one is the primary, and never follows an address that a server suggests.
- **Signing in:** passwords work (SCRAM). Certificates, LDAP, AWS, OIDC and Kerberos don't. When no sign-in database is given, `admin` is tried first and then the opened database.
- **Stopping a query:** the executor keeps a timer. When it runs out, or someone cancels, it ends the statement's session with `killSessions`. The server gets the same limit as `maxTimeMS`, in case that message doesn't arrive.
- **Writing:** a statement changes one document after another, without a transaction around them. Changing the rules of an existing collection (`collMod`) needs the role `dbAdmin`.
- **Values:** the driver hands over the stored types, so `Int64` and `Decimal128` stay exact. JSON exports are in MongoDB's Extended JSON, which keeps the types.
- **Versions:** 5.0 is the oldest that works. The tests have run against 5.0.33, 7.0.39 and 8.0.40, the last one also as a replica set. To try another server that holds the sample data, set `MONGODB_TEST_PORT`.

## Security

| Risk | What UseQuery does |
|---|---|
| Stolen data directory | Passwords are encrypted with AES-256-GCM. The connection's id is part of the encryption, so a value copied to another row can't be decrypted. The key lives outside the database |
| Credentials reaching the browser | `ConnectionDto` has no password field. Saved history masks passwords found in SQL |
| Using UseQuery to probe a network | The host is resolved once, every address is checked, and UseQuery dials the address it checked. Link-local and cloud metadata addresses are always refused; private ones are refused in production unless allowed |
| Using a SQLite connection to read other files | One folder, with links followed before the check. Messages don't say where files are, or whether one exists outside the folder. `ATTACH`, `VACUUM INTO` and `PRAGMA database_list` are refused |
| Redirecting a stored password | Changing a connection's host or port requires the password again |
| Unwanted writes | Read-only transactions by default, SQLite files opened read-only, and for MongoDB a list of statements that only read. Writes need the connection's setting and a confirmation, and are recorded in the audit log |
| Injection | In SQL, values are always parameters, and names are checked against the snapshot and quoted. The driver accepts one statement at a time. In MongoDB filters, a value is only ever a value: a name that begins with `$` is refused |
| Runaway queries | Time limits on every statement, row limits on results, four connections per pool (three for a SQLite file), and real cancellation where the query runs |
| One user's session settings affecting another | Every session ends with `ROLLBACK`, then `DISCARD ALL` in PostgreSQL or a connection reset in MySQL and MariaDB. A SQLite file is opened again for each session, and MongoDB keeps no settings in a session |
| Another website using the helper | It listens on 127.0.0.1 only, answers a single origin, checks the `Host` header, and needs an 80-bit code that is made in the browser and never sent to the server. It reads only, and opens databases on the same computer only, unless it was started with other options |
| Attacks through the page | A strict content security policy with a nonce for each request. The editor and layout worker are served by the app itself, not a CDN |

Known limits: `prefer` and `require` SSL modes encrypt the connection but don't check who is at the other end; choose Verify for that. Without `USEQUERY_TRUST_PROXY`, everyone shares one sign-in rate limit, because UseQuery can't tell visitors apart.

## Staying fast on large databases

- **Rows:** pages are fetched from the server. In the default order, the next page continues from the last key, so it costs the same at any depth. With a custom sort, or when you jump to a page number, the database has to skip rows, which gets slower the further you go.
- **Counts:** large tables show an estimate, usually the database's own, marked "about". Filtered counts are exact when they finish in time.
- **Long values:** cells are cut to 1,000 characters in the grid. The full value loads when you open the row.
- **Export:** rows are streamed through a cursor, so an export doesn't have to fit in memory.
- **Diagrams:** layout runs in a worker. Above 60 tables, related tables are grouped into clusters and only relationships inside a cluster get routed lines.
- **3D and the query editor:** both load only when opened.

## Main choices

| Choice | Reason |
|---|---|
| `pg` rather than an ORM for connected databases | UseQuery has to work with tables it has never seen and show values exactly as stored. An ORM would convert numbers and dates |
| SQLite with Drizzle for UseQuery's own data | One file and no extra service to run |
| PGlite for the sample database | It is real PostgreSQL, so the sample uses the same adapter and queries as a network connection instead of made-up responses |
| ELK for diagram layout | It routes lines between specific columns and handles groups |
| Server state in TanStack Query, preferences in Zustand, location in the URL | Each kind of state has one home, and a copied link opens the same view |
