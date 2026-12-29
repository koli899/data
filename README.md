# Quarry

Quarry is a web app for exploring a database: browse its tables and rows, see how the tables relate, run SQL, and chart the results. It works with PostgreSQL, MySQL (8.0.16 or later), MariaDB (10.5 or later) and SQLite files.

## Run it

You need Node 22 or later and pnpm.

```bash
pnpm install
pnpm dev
```

Open http://localhost:3000, create an account, then choose **Open the sample database**. This adds a fictional coffee importer's database that runs inside the app, so you can try everything without a database of your own. The first start takes about 15 seconds while it loads.

To connect your own database, choose **New connection** and paste a URL such as `postgresql://user:password@host:5432/database`, `mysql://user:password@host:3306/database` or `mariadb://user:password@host:3306/database`. Many hosts call MariaDB "MySQL". If the server turns out to be the other one, the form says so and offers to switch.

### Open a SQLite file

A SQLite database is a file, so there is no address to type. Quarry opens files from one folder on the machine it runs on: `.data/sqlite`, or the folder you set in `QUARRY_SQLITE_DIR`.

1. Copy your file into that folder. To have something to try, run `pnpm sample:sqlite`, which makes `tidewater.db` there.
2. Choose **New connection**, then **SQLite**.
3. Pick the file from the list and connect.

Everyone with an account on this copy of Quarry can open every database in the folder.

### Try a real network connection

```bash
docker compose up -d
```

This starts a small PostgreSQL, MySQL and MariaDB, each with the sample database. To start only one, add its name, as in `docker compose up -d mariadb`. `docker compose down` throws their contents away, so the next start is fresh.

| Database | Role | URL |
|---|---|---|
| PostgreSQL | Read only | `postgresql://quarry_reader:reader-password@localhost:55432/tidewater` |
| PostgreSQL | Owner | `postgresql://quarry_admin:admin-password@localhost:55432/tidewater` |
| MySQL | Read only | `mysql://quarry_reader:reader-password@localhost:53306/tidewater` |
| MySQL | Owner | `mysql://quarry_admin:admin-password@localhost:53306/tidewater` |
| MariaDB | Read only | `mariadb://quarry_reader:reader-password@localhost:53307/tidewater` |
| MariaDB | Owner | `mariadb://quarry_admin:admin-password@localhost:53307/tidewater` |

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

SQL Server and MongoDB appear in the connection form as **Planned**. They have no adapter yet, and Quarry won't try to connect to them.

In MySQL and MariaDB a schema and a database are the same thing. Quarry shows the database you connect to, plus any other database its foreign keys or views reach.

In SQLite a column can hold any value, whatever its type says, and there is no type for dates. Quarry looks at a few rows to find columns that hold dates or JSON, including dates kept as a count of seconds, so you can filter and chart them.

## Reading and writing

Connections are read-only unless you turn on writes for one in its settings. Even then, each statement that changes something has to be confirmed.

For PostgreSQL, MySQL and MariaDB, read-only mode runs every statement in a read-only transaction on the database server. That stops changes to data, but not functions with other effects, such as `pg_terminate_backend` in PostgreSQL. For an important database, also connect with a role that only has the permissions you need.

A SQLite file is opened read-only until you confirm a change. Each statement then runs and is saved on its own, so `BEGIN` and `COMMIT` have no effect and are refused.

## Host it

```bash
pnpm build
QUARRY_ENCRYPTION_KEY=$(cat /path/to/key) pnpm start
```

Create the key once with `openssl rand -base64 32` and keep it somewhere safe. Every setting is described in [.env.example](.env.example).

Before you put it on a network:

- **Serve it over HTTPS.** The session cookie is only sent over HTTPS in production.
- **Decide who can sign up.** Sign-up is open by default. Create your accounts, then set `QUARRY_ALLOW_SIGNUPS=false`.
- **Decide whether it may reach private addresses.** Production blocks them by default. Setting `QUARRY_ALLOW_PRIVATE_NETWORKS=true` lets every account try to connect to hosts on the server's network.
- **Decide which SQLite files belong there.** Every account can open every database in the SQLite folder. Quarry's own database is never offered or opened.
- **Back up the data directory and the key.** They are only useful together.
- **Run one instance.** Rate limits, open connections and running queries are held in memory.

## Work on it

| Command | What it does |
|---|---|
| `pnpm test` | Runs the tests. The network tests are skipped unless the Docker databases are running |
| `pnpm typecheck` | Checks types |
| `pnpm lint` | Checks code style |
| `pnpm sample:sqlite` | Makes the sample database as a SQLite file |
| `pnpm db:generate` | Creates a migration after you change Quarry's own tables |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the code is organised and how to add a database engine.
