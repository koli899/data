import Link from "next/link";
import { STARTERS } from "@/features/connections/starters";
import { BRAND } from "@/shared/brand";
import { ENGINES, engineInfo } from "@/shared/engines";
import type { EngineId } from "@/shared/metadata";
import { ConnectFlow } from "../figures/connect-flow";
import { Code, Doc, Facts, Note, Specs, Step, Steps, type Section } from "../parts";

const url = (id: EngineId) => engineInfo(id).example;
const port = (id: EngineId) => String(engineInfo(id).defaultPort);
const planned = ENGINES.filter((e) => !e.available).map((e) => e.label).join(", ");

/** What each method does, for the table. A test asks the app's own list whether it knows them all. */
export const MONGO_READS = ["find", "findOne", "aggregate", "countDocuments", "estimatedDocumentCount", "distinct", "getIndexes", "stats", "explain"];
export const MONGO_WRITES = ["insertOne", "insertMany", "updateOne", "updateMany", "replaceOne", "deleteOne", "deleteMany", "findOneAndUpdate", "bulkWrite", "createIndex", "dropIndex", "drop", "renameCollection"];
const list = (names: string[]) => names.map((name, i) => <span key={name}>{i > 0 && ", "}<code>{name}</code></span>);

export const databases: Section[] = [
  {
    id: "compare", title: "What works today",
    body: <>
      <Facts label="Supported databases" head={["Database", "Version", "Usual port", "On your computer, through the helper", "From a pasted structure or a backup"]} rows={[
        [<Doc key="p" to="postgresql">PostgreSQL</Doc>, "No minimum set, tested with 16", port("postgres"), "Yes", "Yes"],
        [<Doc key="m" to="mysql">MySQL</Doc>, "8.0.16 or later", port("mysql"), "Yes", "No"],
        [<Doc key="a" to="mariadb">MariaDB</Doc>, "10.5 or later", port("mariadb"), "Yes", "No"],
        [<Doc key="o" to="mongodb">MongoDB</Doc>, "5.0 or later", port("mongodb"), "Yes", "No"],
        [<Doc key="s" to="sqlite">SQLite</Doc>, "Version 3 files", "None, it’s a file", "No", "No"],
      ]} />
      <p>{planned} is planned. The connection form lists it as <strong>Planned</strong> and doesn’t try to connect.</p>
    </>,
  },
  {
    id: "differences", title: "Where they differ",
    body: <>
      <p>Every page works with every database. These are the places where the database itself makes a difference.</p>
      <Facts label="Differences between databases" head={["", "PostgreSQL, MySQL, MariaDB", "SQLite", "MongoDB"]} rows={[
        ["Queries", "SQL", "SQL", "MongoDB shell"],
        ["Relationships", "Declared foreign keys", "Declared foreign keys", "Found in the data"],
        ["Reading only", "A read-only transaction in the database", "The file is opened read-only", "Only statements known to read are run"],
        ["Schema Designer writes", "SQL", "SQL, but no new foreign key on an existing column", "A script with validation rules and indexes"],
        ["Row counts", "The database’s estimate, exact when you filter", "Counted up to 200,000, then estimated", "The database’s own count"],
      ]} />
    </>,
  },
  {
    id: "words", title: "The words on screen",
    body: <>
      <p>{BRAND.name} uses your database’s own words. In MongoDB a table is a <em>collection</em>, a row is a <em>document</em>, a column is a <em>field</em> and a foreign key is a <em>reference</em>, and the SQL Playground is simply called <strong>Playground</strong>. These pages say table and row where both are meant.</p>
    </>,
  },
];

export const postgresql: Section[] = [
  {
    id: "connect", title: "Connect",
    body: <>
      <Specs items={[["URL", <code key="u">{url("postgres")}</code>], ["Usual port", port("postgres")], ["Also accepts", <code key="s">postgres://</code>], ["Tested with", "PostgreSQL 16"]]} />
      <p>Choose <Link href="/connections?new=1">New connection</Link>, paste the URL and choose <strong>Test connection</strong>. A database name and a username are always needed.</p>
    </>,
  },
  {
    id: "read-only-user", title: "Make a user that can only read",
    body: <>
      <p>{BRAND.name} reads in read-only transactions. For a database that matters, let the database enforce it too. Run this as an administrator, once for each schema:</p>
      <Code title="PostgreSQL" lang="sql">{`CREATE ROLE usequery_reader LOGIN PASSWORD 'choose-a-long-password';
GRANT USAGE ON SCHEMA public TO usequery_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO usequery_reader;
-- Tables made later. Run this as the user that makes them.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO usequery_reader;`}</Code>
      <p>From PostgreSQL 14 on, one grant covers every schema, also future ones:</p>
      <Code title="PostgreSQL 14 or later" lang="sql">{`GRANT pg_read_all_data TO usequery_reader;`}</Code>
    </>,
  },
  {
    id: "what-you-see", title: "What you see",
    body: <>
      <p>All schemas the user may open, with tables, partitioned tables, views, materialized views and foreign tables. Enums, comments, checks and indexes are shown with the table they belong to. A table’s <strong>Definition</strong> is written from the database’s metadata, because PostgreSQL doesn’t keep the original statement.</p>
    </>,
  },
  {
    id: "good-to-know", title: "Good to know",
    body: <>
      <Note warn title="A read-only transaction doesn’t stop every function"><p>It stops changes to data. It doesn’t stop functions with other effects, such as <code>pg_terminate_backend</code>. A user without the right to call them does.</p></Note>
      <p>PostgreSQL is also the one database you can open without connecting: <Doc to="local-databases" at="structure">paste its structure</Doc>, or <Doc to="local-databases" at="backup">drop a backup</Doc> into the browser.</p>
    </>,
  },
];

export const mysql: Section[] = [
  {
    id: "connect", title: "Connect",
    body: <>
      <Specs items={[["URL", <code key="u">{url("mysql")}</code>], ["Usual port", port("mysql")], ["Oldest version", "8.0.16"], ["Tested with", "8.0.16, 8.0.19, 8.4 and 9.7"]]} />
      <p>Choose <Link href="/connections?new=1">New connection</Link>, paste the URL and choose <strong>Test connection</strong>. Older servers and TiDB are refused with a message that says so.</p>
    </>,
  },
  {
    id: "read-only-user", title: "Make a user that can only read",
    body: <>
      <p>Run this as an administrator, with the name of your database in place of <code>shop</code>:</p>
      <Code title="MySQL" lang="sql">{`CREATE USER 'usequery_reader'@'%' IDENTIFIED BY 'choose-a-long-password';
GRANT SELECT, SHOW VIEW ON shop.* TO 'usequery_reader'@'%';`}</Code>
      <p>The <code>%</code> allows this user from any address. If the {BRAND.name} server has a fixed one, write that instead.</p>
    </>,
  },
  {
    id: "schemas", title: "Schemas are databases",
    body: <p>In MySQL the two words mean the same thing. {BRAND.name} shows the database you connect to, and any other one that its foreign keys or views reach. The rest are listed at the bottom of the Overview page, and one click opens them.</p>,
  },
  {
    id: "mariadb-instead", title: "If it turns out to be MariaDB",
    body: <p>Many hosts call MariaDB “MySQL”. The test asks the server what it is. When it’s the other one, the form says so and offers a button that switches.</p>,
  },
];

export const mariadb: Section[] = [
  {
    id: "connect", title: "Connect",
    body: <>
      <Specs items={[["URL", <code key="u">{url("mariadb")}</code>], ["Usual port", port("mariadb")], ["Oldest version", "10.5"], ["Tested with", "10.5.4, 10.11, 11.8 and 12.3"]]} />
      <p>A URL that begins with <code>mysql://</code> works as well. The test finds out that the server is MariaDB, and <strong>Use MariaDB</strong> switches the form.</p>
    </>,
  },
  {
    id: "read-only-user", title: "Make a user that can only read",
    body: <>
      <Code title="MariaDB" lang="sql">{`CREATE USER 'usequery_reader'@'%' IDENTIFIED BY 'choose-a-long-password';
GRANT SELECT, SHOW VIEW ON shop.* TO 'usequery_reader'@'%';`}</Code>
      <p>As in MySQL, a schema is a database here. <Doc to="mysql" at="schemas">See how that looks</Doc>.</p>
    </>,
  },
  {
    id: "sign-in", title: "Signing in",
    body: <p>Users with a normal password work. The methods <code>ed25519</code>, <code>parsec</code>, PAM and <code>unix_socket</code> don’t. On many Linux systems <code>root</code> uses <code>unix_socket</code>, so make a user like the one above.</p>,
  },
  {
    id: "good-to-know", title: "Good to know",
    body: <ul>
      <li>JSON columns are shown as <code>json</code>, although MariaDB stores them as long text.</li>
      <li>Sequences, and older versions of rows in system-versioned tables, aren’t listed. You can query both in the <Doc to="sql-playground">SQL Playground</Doc>.</li>
      <li>SQL modes that change how quotes work, such as <code>ORACLE</code>, are switched off while {BRAND.name} is connected.</li>
    </ul>,
  },
];

export const mongodb: Section[] = [
  {
    id: "connect", title: "Connect",
    body: <>
      <Specs items={[["One server", <code key="u">{url("mongodb")}</code>], ["Atlas and other DNS addresses", <code key="s">mongodb+srv://user:password@cluster.example.mongodb.net/database</code>], ["Usual port", port("mongodb")], ["Oldest version", "5.0"], ["Tested with", "5.0.33, 7.0.39 and 8.0.40"]]} />
      <p>For a replica set, write the servers with commas between them: <code>db1.example.com,db2.example.com</code>. {BRAND.name} finds out which one is the primary.</p>
      <p>If you don’t know the name of the database, leave it empty and choose <strong>Test connection</strong>. You get a list to pick from.</p>
    </>,
  },
  {
    id: "read-only-user", title: "Make a user that can only read",
    body: <>
      <p>MongoDB has no read-only mode to switch on, so a user with the <code>read</code> role is worth having. Run this in <code>mongosh</code>, with the name of your database in place of <code>shop</code>:</p>
      <Code title="mongosh" lang="mongo">{`db.getSiblingDB("admin").createUser({
  user: "usequery_reader",
  pwd: "choose-a-long-password",
  roles: [{ role: "read", db: "shop" }],
})`}</Code>
      <p>On Atlas, add a database user under <strong>Database Access</strong> and give it read access. Allow the address of the {BRAND.name} server under <strong>Network Access</strong>.</p>
    </>,
  },
  {
    id: "sign-in", title: "The sign-in database",
    body: <p>A MongoDB user belongs to one database, which isn’t always the one you want to open. Leave <strong>Sign-in database</strong> empty and {BRAND.name} tries <code>admin</code> first and then the database you open. Passwords (SCRAM) work. Certificates, LDAP, AWS, OIDC and Kerberos don’t.</p>,
  },
  {
    id: "queries", title: "Write queries",
    body: <>
      <p>The Playground takes the same commands as the MongoDB shell. If you know SQL, this is how the two compare:</p>
      <Facts label="SQL and MongoDB side by side" head={["In SQL", "In MongoDB"]} rows={[
        [<code key="1">SELECT * FROM orders</code>, <code key="a">db.orders.find()</code>],
        [<code key="2">WHERE status = {"'paid'"}</code>, <code key="b">{`db.orders.find({ status: "paid" })`}</code>],
        [<code key="3">WHERE total {">"} 100</code>, <code key="c">{`db.orders.find({ total: { $gt: 100 } })`}</code>],
        [<code key="4">ORDER BY total DESC LIMIT 10</code>, <code key="d">{`db.orders.find().sort({ total: -1 }).limit(10)`}</code>],
        [<code key="5">SELECT count(*)</code>, <code key="e">{`db.orders.countDocuments()`}</code>],
      ]} />
      <Code title="Orders by status" lang="mongo">{`db.orders.aggregate([
  { $group: { _id: "$status", orders: { $sum: 1 }, revenue: { $sum: "$total" } } },
  { $sort: { revenue: -1 } },
])`}</Code>
      <p>These read: {list(MONGO_READS)}. These write, and need <Doc to="reading-and-writing">writes to be allowed</Doc>: {list(MONGO_WRITES)}. A pipeline with <code>$out</code> or <code>$merge</code> counts as a write too.</p>
      <Note title="It isn’t a JavaScript console"><p>{BRAND.name} reads each statement and never runs it as code. That keeps it safe, and it means that variables, functions and loops don’t work.</p></Note>
    </>,
  },
  {
    id: "fields", title: "Where the fields come from",
    body: <>
      <p>MongoDB has no list of fields. {BRAND.name} reads up to 500 random documents and the 20 newest of each collection, and the collection’s validation rules if it has any. A field inside another one is written with a dot: <code>ship_to.city</code>.</p>
      <p>A field that is very rare can be missing from the list. You still see it when you open a document that has it.</p>
    </>,
  },
  {
    id: "relationships", title: "Where the relationships come from",
    body: <p>MongoDB doesn’t declare any either. {BRAND.name} takes ids from the sample and looks for them in the other collections. Only what is really found becomes a line in the <Doc to="relationships">diagram</Doc>, and its details say how many ids were checked and how many matched.</p>,
  },
  {
    id: "writing", title: "When you write",
    body: <p>A statement changes one document after another. If it stops halfway, the documents it already changed stay changed. Dropping a whole database is refused. Drop the collections one by one instead.</p>,
  },
];

export const sqlite: Section[] = [
  {
    id: "open", title: "Open a file",
    body: <>
      <p>A SQLite database is a file, so there is no address to type. {BRAND.name} opens files from one folder on the server it runs on.</p>
      <Steps>
        <Step title="Put the file in the folder"><p>The folder is <code>.data/sqlite</code>, or the one set in <Doc to="configuration" at="settings"><code>USEQUERY_SQLITE_DIR</code></Doc>. The name should end in <code>.db</code>, <code>.sqlite</code>, <code>.db3</code>, <code>.sqlite3</code>, <code>.s3db</code> or <code>.sl3</code> to be listed.</p></Step>
        <Step title="Choose New connection, then SQLite"><p>The files in the folder are listed. Pick one and choose <strong>Connect</strong>.</p></Step>
      </Steps>
      <p>To have something to try on your own copy of {BRAND.name}, run <code>pnpm sample:sqlite</code>. It puts <code>tidewater.db</code> in the folder.</p>
      <Note warn title="Everyone with an account can open every file in the folder"><p>Don’t point it at a folder with private files.</p></Note>
    </>,
  },
  {
    id: "types", title: "Dates and JSON",
    body: <p>In SQLite any column can hold any value, and there is no type for dates. {BRAND.name} looks at a few rows of each table to find columns that hold dates or JSON, also dates kept as a count of seconds, so that you can filter and chart them.</p>,
  },
  {
    id: "writing", title: "When you write",
    body: <>
      <p>The file is opened read-only until you confirm a change. Each statement then runs and is saved on its own, so <code>BEGIN</code> and <code>COMMIT</code> are refused. <code>ATTACH</code> and <code>VACUUM INTO</code> are always refused, because they reach other files on the server.</p>
      <p>SQLite can’t add a foreign key to a column that already exists. The <Doc to="schema-designer">Schema Designer</Doc> tells you before it writes any SQL.</p>
    </>,
  },
  {
    id: "limits", title: "What doesn’t work",
    body: <ul>
      <li>Encrypted files don’t open.</li>
      <li>Tables made by an extension that isn’t built in, such as SpatiaLite, are listed without columns.</li>
      <li>Searching ignores capitals only for the letters A to Z.</li>
      <li>The helper can’t open SQLite files on your own computer yet.</li>
    </ul>,
  },
];

export const localDatabases: Section[] = [
  {
    id: "why", title: "Why it takes an extra step",
    body: <>
      <p>A website can’t reach a database on your computer, and neither can the server behind it. If {BRAND.name} runs on your own computer too, you don’t need any of this: connect to <code>localhost</code> as usual.</p>
      <p>Otherwise there are three ways in. In all of them the data stays on your computer and never passes through the {BRAND.name} server.</p>
      <ConnectFlow start="helper" />
      <Facts label="Ways to open a local database" head={["Choose", "What you get", "Works with"]} rows={[
        [<Doc key="h" to="local-databases" at="helper">On this computer</Doc>, "The live database, through a small helper program", "PostgreSQL, MySQL, MariaDB and MongoDB"],
        [<Doc key="s" to="local-databases" at="structure">Paste the structure</Doc>, "The tables and the diagram, without rows", "PostgreSQL"],
        [<Doc key="b" to="local-databases" at="backup">Drop a backup</Doc>, "A copy to browse and query inside the browser", "PostgreSQL backups in plain SQL"],
      ]} />
    </>,
  },
  {
    id: "helper", title: "Open a live database",
    body: <>
      <Steps>
        <Step title="Copy the command"><p>Choose <Link href="/connections?new=1&how=computer">New connection, then On this computer</Link>. The command there has a private code in it, so copy it from that page and not from someone else.</p></Step>
        <Step title="Run it on the computer that has the database"><p>Paste it into a terminal. The helper starts, and you keep that window open while you work.</p></Step>
        <Step title="Go back to the page"><p>It connects by itself and lists the databases it found. Choose one and enter its username, password and database name.</p></Step>
      </Steps>
      <p>To stop, press <strong>Ctrl C</strong> in the terminal. The helper forgets the passwords when it stops, so you enter them again the next time.</p>
      <Note title="Your browser may ask for permission"><p>Chrome and Edge ask whether the page may reach apps on this device. Choose <strong>Allow</strong>. Safari can block it, so use Chrome, Edge or Firefox if nothing happens. It doesn’t work from a phone or a tablet.</p></Note>
    </>,
    more: [
      {
        id: "languages", title: "Without Node.js",
        body: <>
          <p>The usual command needs Node.js 20.19 or later. If the computer doesn’t have it, choose something it does have. It doesn’t have to be what your project is written in.</p>
          <Facts label="What each command needs" head={["Choose", "It needs"]} rows={[
            ["Node.js", "Node.js 20.19 or later"], ...STARTERS.map((s) => [s.label, s.needs.charAt(0).toUpperCase() + s.needs.slice(1)]),
            ["None of these", "Nothing. You download one file for Windows, Mac or Linux and open it"],
          ]} />
          <p>If the page only offers Node.js, this copy of {BRAND.name} was built without the downloads. The person who runs it can <Doc to="self-hosting" at="helper-downloads">add them</Doc>.</p>
        </>,
      },
      {
        id: "options", title: "What it may do",
        body: <>
          <p>On its own the helper only reads, and only opens databases on the same computer. Two options at the end of the command change that:</p>
          <Facts label="Options of the helper" head={["Option", "What it allows"]} rows={[
            [<code key="w">--allow-writes</code>, "Changing data, after you confirm each statement"],
            [<code key="n">--network</code>, "Databases on other computers in your network"],
          ]} />
          <p>It listens on <code>127.0.0.1</code>, so other computers can’t connect to it. It answers one website only, and only with your code.</p>
        </>,
      },
    ],
  },
  {
    id: "structure", title: "Paste the structure",
    body: <>
      <p>This shows the tables and how they relate. It reads names, never rows, and there is nothing to install.</p>
      <Steps>
        <Step title="Copy the query"><p>Choose <Link href="/connections?new=1&how=structure">New connection, then Paste the structure</Link>, and copy the query it shows.</p></Step>
        <Step title="Run it in your database"><p>Any tool will do, such as pgAdmin, DBeaver or psql. In psql, end it with <code>\g structure.txt</code> instead of the semicolon to save the result to a file.</p></Step>
        <Step title="Paste the result"><p>Or choose the file. Then choose <strong>Open the diagram</strong>.</p></Step>
      </Steps>
    </>,
  },
  {
    id: "backup", title: "Drop a backup",
    body: <>
      <p>A real PostgreSQL runs inside your browser and loads the file. You work on a copy, so nothing can happen to the original, and the file isn’t uploaded.</p>
      <Code title="Terminal">{`pg_dump your-database > backup.sql`}</Code>
      <p>Choose <Link href="/connections?new=1&how=backup">New connection, then Drop a backup</Link>, and drop the file there. Plain SQL works, also compressed as <code>.sql.gz</code>, up to 200 MB. If some statements can’t be run, you see which ones and why before you open the copy.</p>
    </>,
  },
  {
    id: "where-kept", title: "Where these connections are kept",
    body: <p>In the browser that made them. You won’t see them in another browser, and clearing the site’s data removes them, together with their history and saved queries. Signing out doesn’t. On a shared computer, delete the connections before you leave.</p>,
  },
];
