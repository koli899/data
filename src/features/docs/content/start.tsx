import Link from "next/link";
import { BRAND } from "@/shared/brand";
import { WORKING_ENGINES } from "@/shared/engines";
import { ConnectFlow } from "../figures/connect-flow";
import { UrlParts } from "../figures/url-parts";
import { Screen } from "../figures/screen";
import connectDark from "../shots/connect-dark.webp";
import connectLight from "../shots/connect-light.webp";
import { Code, Doc, Facts, Note, Step, Steps, type Section } from "../parts";

export const quickStart: Section[] = [
  {
    id: "account", title: "Create an account",
    body: <>
      <p>Choose <Link href="/sign-up">Create an account</Link> and enter a name, an email address and a password of at least 10 characters. The account exists on this server only. Nothing is sent by email.</p>
      <p>If there is no such button, sign-up is turned off here. Ask the person who runs this copy of {BRAND.name} for an account, or <Doc to="self-hosting">run your own</Doc>.</p>
    </>,
  },
  {
    id: "sample", title: "Open the sample database",
    body: <>
      <p>You don’t need a database to try everything. On the Connections page, choose <strong>Just looking? Open the sample database</strong>. If you already have connections, the button is called <strong>Add sample data</strong>.</p>
      <p>It holds the records of a made-up coffee importer: 22 tables in five schemas and 180,000 rows, running on real PostgreSQL inside the app. It can’t be changed, so there is nothing to break.</p>
    </>,
  },
  {
    id: "first-look", title: "Take a first look",
    body: <>
      <Steps>
        <Step title="See the whole database"><p><Doc to="overview">Overview</Doc> opens first. The cross-section draws every table to scale, so the big ones stand out.</p></Step>
        <Step title="Open a table"><p>In the <Doc to="explorer">Database Explorer</Doc>, pick <code>sales.orders</code>. Select a column’s name to sort by it. A column with a green arrow points at another table: move over one of its cells and select the arrow to open that row.</p></Step>
        <Step title="See how it fits together"><p><Doc to="relationships">Relationships</Doc> draws the keys between the tables. Select a table and the ones it isn’t connected to step back.</p></Step>
        <Step title="Ask a question"><p>In the <Doc to="sql-playground">SQL Playground</Doc>, paste this and choose <strong>Run</strong>:</p>
          <Code title="Best sellers in the sample database" lang="sql">{`SELECT p.name, sum(i.quantity) AS sold
FROM sales.order_items i
JOIN catalog.products p ON p.id = i.product_id
GROUP BY p.name
ORDER BY sold DESC
LIMIT 10;`}</Code>
          <p>Then choose <strong>Chart</strong> above the result to see it as bars.</p></Step>
      </Steps>
    </>,
  },
  {
    id: "your-database", title: "Connect your own",
    body: <>
      <Steps>
        <Step title="Choose New connection"><p>It’s on the <Link href="/connections">Connections</Link> page.</p></Step>
        <Step title="Paste the connection URL"><p>Your hosting provider shows it, often under “Connect” or “Connection string”. The form fills itself in.</p></Step>
        <Step title="Test, then connect"><p><strong>Test connection</strong> tells you what is wrong before anything is saved. <strong>Connect</strong> saves it and opens the overview.</p></Step>
      </Steps>
      <p>{BRAND.name} works with {WORKING_ENGINES}. A connection only reads until you <Doc to="reading-and-writing" at="turn-on">allow it to write</Doc>. If the database is on your own computer and {BRAND.name} isn’t, there is <Doc to="local-databases">another way in</Doc>.</p>
    </>,
  },
];

export const howItWorks: Section[] = [
  {
    id: "the-path", title: "Who talks to your database",
    body: <>
      <p>{BRAND.name} has three parts: the page in your browser, the {BRAND.name} server, and your database. The server connects to the database. Your browser never does. Choose a case to see the path a request takes.</p>
      <ConnectFlow />
      <Note title="Why localhost doesn’t work on a hosted copy"><p><code>localhost</code> means “this same computer”. The server does the connecting, so for it <code>localhost</code> is the server, not the computer in front of you. That is what the helper is for.</p></Note>
    </>,
  },
  {
    id: "one-request", title: "What happens when you open a table",
    body: <Steps>
      <Step title="Your browser asks for one page"><p>It names the connection, the table, the filters and the page. It doesn’t have the database’s password and doesn’t send one.</p></Step>
      <Step title="The server checks the request"><p>You have to be signed in, the connection has to be yours, and the table has to exist.</p></Step>
      <Step title="It opens a connection, or uses one that is open"><p>The saved password is decrypted for this. There are at most four connections to one database, and they close after five idle minutes.</p></Step>
      <Step title="The database runs one query"><p>It runs read-only, with a time limit. Sorting and filtering happen in the database, so a table with millions of rows is no problem for your browser.</p></Step>
      <Step title="One page of rows comes back"><p>Very long values are shortened. The full value loads when you open the row.</p></Step>
    </Steps>,
  },
  {
    id: "structure", title: "The structure is read ahead",
    body: <>
      <p>When you first open a database, {BRAND.name} reads its structure: tables, columns, keys, indexes and views. The sidebar, the diagram, search and completion all use that one copy, so they always agree.</p>
      <p>The copy is kept for ten minutes. If someone changes the structure with another tool and you can’t wait, choose <strong>Refresh</strong> on the Overview page, or press <strong>Ctrl K</strong> and choose <strong>Refresh schema</strong>. Changes you make in {BRAND.name} itself are picked up right away.</p>
    </>,
  },
  {
    id: "what-is-kept", title: "What the server keeps",
    body: <>
      <Facts label="What the server keeps" head={["Kept", "How"]} rows={[
        ["Your account", "Name, email and a hash of your password"],
        ["Connections", "The address, and the password encrypted with a key that is stored elsewhere"],
        ["Saved queries and history", "The text of each query. Passwords inside it are masked"],
        ["Activity", "Sign-ins, connection changes, exports and writes, so that you can check them"],
      ]} />
      <p>Rows from your database are not on this list. They pass through and are gone.</p>
    </>,
  },
];

export const connections: Section[] = [
  {
    id: "url", title: "Paste a connection URL",
    body: <>
      <p>A connection URL holds everything needed to reach a database, on one line. Paste it into the first field and the rest fills itself in. Choose a part to see what it means.</p>
      <UrlParts />
      <p>Passwords with characters such as <code>#</code>, <code>/</code> or <code>@</code> work as they are. Quotes around the URL and a <code>psql</code> in front of it are ignored. After it’s read, the password disappears from the field.</p>
      <p>{BRAND.name} recognises addresses from Supabase, Neon, Amazon RDS, Railway, Render, Azure, Aiven, DigitalOcean, Timescale, PlanetScale and MongoDB Atlas, and turns encryption on for them.</p>
      <Screen light={connectLight} dark={connectDark} alt="The New connection form with a URL pasted in and a successful test beside it." />
    </>,
  },
  {
    id: "ssl", title: "Choose how it is encrypted",
    body: <>
      <Facts label="SSL settings" head={["SSL", "What it does", "When to use it"]} rows={[
        ["Prefer", "Encrypts when the server offers it", "A database on your own network"],
        ["Require", "Always encrypts, but doesn’t check who answers", "Hosts whose certificate can’t be checked"],
        ["Verify", "Encrypts and checks the server’s certificate", "Everything that crosses the internet"],
        ["Off", "Never encrypts", "A server without TLS on a network you trust"],
      ]} />
      <p>With <strong>Verify</strong> you can paste a CA certificate under <strong>More options</strong>. Leave it empty when the certificate is publicly trusted.</p>
      <p>A setting in the URL is respected, for example <code>?sslmode=require</code>, <code>?ssl-mode=VERIFY_IDENTITY</code> or <code>?tls=true</code>.</p>
    </>,
  },
  {
    id: "test", title: "Test it first",
    body: <>
      <p><strong>Test connection</strong> tries the address without saving it. When it works, you see the version, how fast the server answered, whether the line is encrypted, and whether the user is able to write.</p>
      <p>When it doesn’t, the message says what to check. <Doc to="troubleshooting" at="messages">Troubleshooting</Doc> lists them all. <strong>Save without connecting</strong> keeps the details for later, for example when the server is down.</p>
    </>,
  },
  {
    id: "more-options", title: "More options",
    body: <Facts label="More options" head={["Option", "What it is for"]} rows={[
      ["Colour", "Tells connections apart at a glance. Many people keep one colour for production"],
      ["CA certificate", "Shown when SSL is set to Verify"],
      ["Sign-in database", <>MongoDB only: the database that holds the user. <Doc to="mongodb" at="sign-in">Usually found for you</Doc></>],
      ["Allow writes", <>Off by default. <Doc to="reading-and-writing">Read this first</Doc></>],
    ]} />,
  },
  {
    id: "private-addresses", title: "Addresses a hosted copy refuses",
    body: <>
      <p>A copy that runs in production doesn’t connect to <code>localhost</code> or to private networks such as <code>10.x</code> and <code>192.168.x</code>. Otherwise anyone with an account could look around the server’s own network.</p>
      <p>The person who runs it can <Doc to="configuration" at="settings">allow private networks</Doc>. For a database on your own computer, use <Doc to="on-this-computer">the helper</Doc>. The form offers it when an address is refused.</p>
    </>,
  },
  {
    id: "manage", title: "Change or remove a connection",
    body: <>
      <p>On the Connections page, the <strong>…</strong> menu has <strong>Reconnect</strong>, <strong>Edit</strong> and <strong>Delete</strong>. If you change the host or the port, enter the password again. That keeps a saved password from being sent to another server.</p>
      <p>Deleting a connection also deletes its saved queries. The database itself isn’t touched.</p>
    </>,
  },
];
