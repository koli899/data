# UseQuery

UseQuery is a web app for exploring a database: browse its tables and rows, see how the tables relate, run queries, and chart the results. It works with PostgreSQL, MySQL (8.0.16 or later), MariaDB (10.5 or later), MongoDB (5.0 or later) and SQLite files.

The full documentation is part of the app: start it and open `/docs`. It covers how to connect each database, what every page does, and how to run your own copy.

## Run it

You need Node 22 or later and pnpm.

```bash
pnpm install
pnpm dev
```

Open http://localhost:3000, create an account, then choose **Open the sample database**. This adds a fictional coffee importer's database that runs inside the app, so you can try everything without a database of your own. The first start takes about 15 seconds while it loads.

To connect your own database, choose **New connection** and paste its URL:

| Database | URL |
|---|---|
| PostgreSQL | `postgresql://user:password@host:5432/database` |
| MySQL | `mysql://user:password@host:3306/database` |
| MariaDB | `mariadb://user:password@host:3306/database` |
| MongoDB | `mongodb://user:password@host:27017/database` |
| MongoDB Atlas | `mongodb+srv://user:password@cluster.example.mongodb.net/database` |

Many hosts call MariaDB "MySQL". If the server turns out to be the other one, the form says so and offers to switch. If a MongoDB URL names no database, test the connection and pick one from the list.

### Open a database on your own computer

A website can't reach a database on your computer by itself. When UseQuery runs on another machine, **New connection** has three ways around that. In all of them the data stays on your computer and never passes through UseQuery's server.

| Way | What you get | Works with |
|---|---|---|
| **On this computer** | The live database, through a small helper program | PostgreSQL, MySQL, MariaDB, MongoDB |
| **Paste the structure** | Tables, columns and the diagram, without rows. You run one query and paste its result | PostgreSQL |
| **Drop a backup** | A copy to browse and query, in a PostgreSQL that runs inside the browser | PostgreSQL backups in plain SQL, up to 200 MB: `pg_dump your-database > backup.sql` |

To use the helper:

1. Choose **New connection**, then **On this computer**, and copy the command. It has a private code in it.
2. Run it in a terminal on the computer that has the database. It needs Node 20.19 or later. Keep the terminal open.
   Without Node, choose something else that the computer has: Python, Java, C#, Go, Rust, PHP or Ruby. The page then shows a command for that. With none of these, download the helper as one file for Windows, Mac or Linux. These choices are only there when the server [has the files](#host-it).
3. Go back to the page. It lists the databases it found. Choose one, then enter the username, password and database name.

The helper only reads, unless you add `--allow-writes`, and only opens databases on the same computer, unless you add `--network`. It forgets passwords when it stops, so you enter them again the next time.

Chrome and Edge ask for permission to reach apps on your device. Choose **Allow**. Safari may block it, so use another browser if nothing happens.

These connections are kept in the browser that made them. You won't see them in another browser, and clearing the site's data removes them, together with their history and saved queries. Signing out doesn't: on a shared computer, delete the connections first.

### Open a SQLite file

A SQLite database is a file, so there is no address to type. UseQuery opens files from one folder on the machine it runs on: `.data/sqlite`, or the folder you set in `USEQUERY_SQLITE_DIR`.

1. Copy your file into that folder. To have something to try, run `pnpm sample:sqlite`, which makes `tidewater.db` there.
2. Choose **New connection**, then **SQLite**.
3. Pick the file from the list and connect.

Everyone with an account on this copy of UseQuery can open every database in the folder.

### Try a real network connection

```bash
docker compose up -d
```

This starts a small PostgreSQL, MySQL, MariaDB and MongoDB, each with the sample database. To start only one, add its name, as in `docker compose up -d mariadb`. `docker compose down` throws their contents away, so the next start is fresh.

| Database | Role | URL |
|---|---|---|
| PostgreSQL | Read only | `postgresql://quarry_reader:reader-password@localhost:55432/tidewater` |
| PostgreSQL | Owner | `postgresql://quarry_admin:admin-password@localhost:55432/tidewater` |
| MySQL | Read only | `mysql://quarry_reader:reader-password@localhost:53306/tidewater` |
| MySQL | Owner | `mysql://quarry_admin:admin-password@localhost:53306/tidewater` |
| MariaDB | Read only | `mariadb://quarry_reader:reader-password@localhost:53307/tidewater` |
| MariaDB | Owner | `mariadb://quarry_admin:admin-password@localhost:53307/tidewater` |
| MongoDB | Read only | `mongodb://quarry_reader:reader-password@localhost:57017/tidewater` |
| MongoDB | Read and write | `mongodb://quarry_writer:writer-password@localhost:57017/tidewater` |

## What's in it

| Page | What you can do |
|---|---|
| Overview | See the database's size, busiest tables and structure at a glance |
| Database Explorer | Page, sort, filter and search rows; follow foreign keys; export CSV or JSON |
| Relationships | Explore a diagram of the real foreign keys, flat or in 3D |
| Schema Designer | Sketch tables, then copy the SQL or run it |
| SQL Playground | Write SQL with completion for your own schema, save queries, cancel long ones |
| Data Visualization | Turn a table or query into a chart |
| Query History | Find and rerun earlier queries |

Press Ctrl K (⌘K on a Mac) to jump to any table, column or page.

SQL Server appears in the connection form as **Planned**. It has no adapter yet, and UseQuery won't try to connect to it.

In MySQL and MariaDB a schema and a database are the same thing. UseQuery shows the database you connect to, plus any other database its foreign keys or views reach.

In SQLite a column can hold any value, whatever its type says, and there is no type for dates. UseQuery looks at a few rows to find columns that hold dates or JSON, including dates kept as a count of seconds, so you can filter and chart them.

MongoDB has no tables and no SQL, so UseQuery speaks of collections, documents and fields, and the SQL Playground becomes the **Playground**:

- **Queries** are written as in the MongoDB shell, for example `db.orders.find({ status: "paid" }).sort({ total: -1 })`. Variables, functions and loops don't work.
- **Fields** come from a sample of a few hundred documents in each collection, plus the collection's own validation rules. A field that is very rare can be missing from the list. It still shows when you open the document.
- **Relationships** are found in the data. MongoDB doesn't declare any, so UseQuery takes ids from the sample and looks for them in the other collections.
- **The Schema Designer** writes a script that creates collections with validation rules and indexes.

## Reading and writing

Connections are read-only unless you turn on writes for one in its settings. Even then, each statement that changes something has to be confirmed.

For PostgreSQL, MySQL and MariaDB, read-only mode runs every statement in a read-only transaction on the database server. That stops changes to data, but not functions with other effects, such as `pg_terminate_backend` in PostgreSQL. For an important database, also connect with a role that only has the permissions you need.

A SQLite file is opened read-only until you confirm a change. Each statement then runs and is saved on its own, so `BEGIN` and `COMMIT` have no effect and are refused.

MongoDB has no read-only mode to switch on. UseQuery reads each statement itself and only runs the kinds it knows, so in read-only mode anything that isn't a known way of reading is refused. For an important database, connect with a user that only has the `read` role. A change takes effect document by document: if a statement stops halfway, the documents it already changed stay changed.

## Host it

```bash
pnpm build
USEQUERY_ENCRYPTION_KEY=$(cat /path/to/key) pnpm start
```

Create the key once with `openssl rand -base64 32` and keep it somewhere safe. Every setting is described in [.env.example](.env.example). Settings from before the app was renamed, which begin with `QUARRY_`, still work.

Before you put it on a network:

- **Serve it over HTTPS.** The session cookie is only sent over HTTPS in production.
- **Decide who can sign up.** Sign-up is open by default. Create your accounts, then set `USEQUERY_ALLOW_SIGNUPS=false`.
- **Decide whether it may reach private addresses.** Production blocks them by default. Setting `USEQUERY_ALLOW_PRIVATE_NETWORKS=true` lets every account try to connect to hosts on the server's network.
- **Decide which SQLite files belong there.** Every account can open every database in the SQLite folder. The app's own database is never offered or opened.
- **Back up the data directory and the key.** They are only useful together.
- **Let people use the helper.** `pnpm build` puts it in `public/vendor/local`, and the page tells people to run it from there, so there is nothing to publish. Someone who runs it trusts your copy of UseQuery with their local databases, one more reason for HTTPS.
- **Offer the helper to people without Node.** Run `pnpm build:downloads` before `pnpm build`. It makes one file for each system with Node.js inside, in `public/vendor/downloads`: about 100 MB for Windows and 45 MB for each of the other four. The first run downloads about 350 MB from nodejs.org and checks it. The commands for other languages use these files too. Skip it and the page only offers the `npx` command. Run it again after you update UseQuery. The files aren't signed, so Windows warns people when they open theirs.
- **Run one instance.** Rate limits, open connections and running queries are held in memory.

## Work on it

| Command | What it does |
|---|---|
| `pnpm test` | Runs the tests. The network tests are skipped unless the Docker databases are running |
| `TEST_STARTERS=docker pnpm test tests/starters.test.ts` | Tests the commands for all seven languages, each in a container. Without the setting, only the languages you have installed are tested |
| `pnpm typecheck` | Checks types |
| `pnpm lint` | Checks code style |
| `node scripts/build-local.mjs` | Builds the helper and the in-browser PostgreSQL again after you change `src/local` or an adapter. `pnpm dev` and `pnpm build` do it when they start |
| `pnpm build:downloads` | Builds the helper as downloads with Node.js inside. It isn't a part of `pnpm build`, because it's slow the first time and the files are large |
| `pnpm sample:sqlite` | Makes the sample database as a SQLite file |
| `pnpm db:generate` | Creates a migration after you change the app's own tables |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the code is organised and how to add a database engine.
