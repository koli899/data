import Link from "next/link";
import { PasswordPath } from "@/features/landing/password-path";
import { PAGE_SIZES } from "@/shared/browse";
import { BRAND } from "@/shared/brand";
import { CONNECTION_STATES, type ConnectionState } from "@/shared/connection";
import { ROW_LIMITS } from "@/shared/query";
import { formatNumber } from "@/shared/format";
import { WriteGuard } from "../figures/write-guard";
import { Code, Doc, Facts, Note, Step, Steps, type Section } from "../parts";

const words = (items: readonly (string | number)[], last = "or") => `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`;

export const readingAndWriting: Section[] = [
  {
    id: "default", title: "Reading is the default",
    body: <>
      <p>A new connection only reads. Try it here: this is the same check the app makes before it runs a statement.</p>
      <WriteGuard />
      <p>The page’s own check is a help, not the lock. The server looks at every statement again, and the database is told to refuse changes as well:</p>
      <Facts label="How each database is kept read-only" head={["Database", "How changes are refused"]} rows={[
        ["PostgreSQL, MySQL, MariaDB", "Every statement runs in a read-only transaction"],
        ["SQLite", "The file is opened read-only"],
        ["MongoDB", <>Only statements that are known to read are run. MongoDB has no read-only mode, so use a <Doc to="mongodb" at="read-only-user">user that can only read</Doc> as well</>],
      ]} />
    </>,
  },
  {
    id: "turn-on", title: "Allow changes",
    body: <>
      <Steps>
        <Step title="Edit the connection"><p>On the <Link href="/connections">Connections</Link> page, open the <strong>…</strong> menu and choose <strong>Edit</strong>.</p></Step>
        <Step title="Turn on Allow writes"><p>It’s under <strong>More options</strong>. From then on the connection has a <strong>Writes on</strong> label.</p></Step>
        <Step title="Confirm each change"><p>A statement that changes something shows a dialog with its text and the name of the connection. Nothing runs before you confirm.</p></Step>
      </Steps>
      <p>Your database user needs the rights too. For a database on your own computer, start the helper with <Doc to="local-databases" at="options"><code>--allow-writes</code></Doc>. The sample database can’t be changed.</p>
    </>,
  },
  {
    id: "destructive", title: "Destructive statements",
    body: <p>Some statements get a stronger warning: <code>DROP</code>, <code>TRUNCATE</code>, an <code>ALTER</code> that drops something, and an <code>UPDATE</code> or <code>DELETE</code> without a <code>WHERE</code>. For MongoDB these are <code>drop</code>, and <code>deleteMany</code> or <code>updateMany</code> with an empty filter.</p>,
  },
  {
    id: "no-undo", title: "There is no undo",
    body: <>
      <p>A confirmed statement is committed at once. <strong>Run all</strong> runs statements one at a time and stops at the first error, and what ran before stays done.</p>
      <Note warn title="Try a change as a query first"><p>Before an <code>UPDATE</code> or <code>DELETE</code>, run a <code>SELECT</code> with the same <code>WHERE</code>. It shows exactly which rows you are about to change.</p></Note>
      <p>Every write is recorded under <Doc to="account" at="activity">Activity</Doc> in your settings.</p>
    </>,
  },
];

export const security: Section[] = [
  {
    id: "passwords", title: "Where your password goes",
    body: <>
      <p>A database password is encrypted with AES-256-GCM before it’s saved. The key is kept outside the database, so a stolen copy of the data is of no use without it. The password is never sent back to a browser, not even to yours.</p>
      <PasswordPath />
    </>,
  },
  {
    id: "protection", title: "What is protected, and how",
    body: <Facts label="Protection" head={["Risk", `What ${BRAND.name} does`]} rows={[
      ["Changes by accident", <>Connections read only, and <Doc to="reading-and-writing">each change is confirmed</Doc></>],
      ["A query that never ends", "Every statement has a time limit and every result a row limit. Cancelling stops the query in the database"],
      ["Someone redirects a saved password", "Changing a connection’s host or port needs the password again"],
      ["Looking around the server’s network", "Private and internal addresses are refused in production unless you allow them. Cloud metadata addresses are always refused"],
      ["Another account’s data", "Connections, saved queries and history belong to one account. Someone else’s connection is treated as if it didn’t exist"],
      ["Another website using the helper", "The helper answers one website, on your computer only, and needs a code that is never sent to the server"],
      ["Scripts injected into the page", "A strict content security policy. Nothing is loaded from other websites"],
    ]} />,
  },
  {
    id: "read-only-users", title: "Add a second lock",
    body: <p>For a database that matters, connect with a user that can only read. Then the database refuses changes, whatever happens in {BRAND.name}. The commands for <Doc to="postgresql" at="read-only-user">PostgreSQL</Doc>, <Doc to="mysql" at="read-only-user">MySQL</Doc>, <Doc to="mariadb" at="read-only-user">MariaDB</Doc> and <Doc to="mongodb" at="read-only-user">MongoDB</Doc> are ready to copy.</p>,
  },
  {
    id: "good-to-know", title: "What to know before you rely on it",
    body: <ul>
      <li><strong>Prefer</strong> and <strong>Require</strong> encrypt the line but don’t check who is at the other end. Choose <strong><Doc to="connections" at="ssl">Verify</Doc></strong> for anything that crosses the internet.</li>
      <li>A read-only transaction stops changes to data. It doesn’t stop functions with other effects, such as <code>pg_terminate_backend</code> in PostgreSQL.</li>
      <li>Everyone with an account can open every file in the <Doc to="sqlite">SQLite folder</Doc>.</li>
      <li>The downloads of the helper aren’t signed, so Windows warns people when they open theirs.</li>
    </ul>,
  },
];

export const selfHosting: Section[] = [
  {
    id: "what-you-need", title: "What you need",
    body: <p>A computer with Node.js 22 or later and pnpm. {BRAND.name} is one app that keeps everything in one folder, so there is no other service to set up.</p>,
  },
  {
    id: "try-it", title: "Try it on your computer",
    body: <>
      <p>In the folder with the source code:</p>
      <Code title="Terminal">{`pnpm install
pnpm dev`}</Code>
      <p>Open <code>http://localhost:3000</code> and create an account. This way {BRAND.name} may connect to <code>localhost</code> and your own network, and it makes its own key.</p>
    </>,
  },
  {
    id: "production", title: "Put it on a server",
    body: <>
      <Steps>
        <Step title="Make a key, once"><p>It encrypts the saved database passwords. Keep it somewhere safe and not in the source code. If you lose it, every password has to be entered again.</p>
          <Code title="Terminal">{`openssl rand -base64 32`}</Code></Step>
        <Step title="Build"><Code title="Terminal">{`pnpm install
pnpm build`}</Code></Step>
        <Step title="Start"><p>Use your own way to keep the key secret. It listens on port 3000, or on the one in <code>PORT</code>.</p>
          <Code title="Terminal">{`USEQUERY_ENCRYPTION_KEY=$(cat /path/to/key) pnpm start`}</Code></Step>
        <Step title="Serve it over HTTPS"><p>Put a web server such as Caddy or nginx in front of it. Without HTTPS nobody can sign in, because the session cookie is only sent over an encrypted line. The proxy has to pass on the original <code>Host</code> header.</p></Step>
      </Steps>
    </>,
  },
  {
    id: "checklist", title: "Before you share the address",
    body: <ul>
      <li><strong>Decide who can sign up.</strong> Anyone can at first. Create your accounts, then set <code>USEQUERY_ALLOW_SIGNUPS=false</code>.</li>
      <li><strong>Decide whether it may reach private addresses.</strong> If your databases are on the same network, set <code>USEQUERY_ALLOW_PRIVATE_NETWORKS=true</code>. Every account can then try to connect to hosts there.</li>
      <li><strong>Tell it about the proxy.</strong> With <code>USEQUERY_TRUST_PROXY=true</code> it can tell visitors apart when it limits sign-in attempts. Only do this if your proxy sets <code>X-Forwarded-For</code>.</li>
      <li><strong>Look at the SQLite folder.</strong> Every account can open every database in it.</li>
      <li><strong>Run one instance.</strong> Open connections, running queries and rate limits are held in memory.</li>
    </ul>,
  },
  {
    id: "backups", title: "Back it up",
    body: <p>Back up the data folder, <code>.data</code> unless you changed it, together with the key. One is of no use without the other. Stop {BRAND.name} while you copy, so that nothing is written halfway.</p>,
  },
  {
    id: "updates", title: "Update it",
    body: <>
      <p>Get the new source code, build again and restart. Its own database is updated when it starts.</p>
      <Code title="Terminal">{`git pull
pnpm install
pnpm build`}</Code>
    </>,
  },
  {
    id: "helper-downloads", title: "Offer the helper without Node.js",
    body: <>
      <p>People who <Doc to="local-databases">open a database on their own computer</Doc> need Node.js, unless you build the downloads. They are also what the commands for Python, Java and the other languages use.</p>
      <Code title="Terminal">{`pnpm build:downloads
pnpm build`}</Code>
      <p>The first time, this gets about 350 MB from nodejs.org and checks it. The result is one file for each system: about 100 MB for Windows and 45 MB for each of the others. Run it again when you update {BRAND.name}.</p>
    </>,
  },
];

export const configuration: Section[] = [
  {
    id: "settings", title: "Settings",
    body: <>
      <p>Settings are environment variables. For development, put them in a file named <code>.env.local</code>. Only the key is needed in production.</p>
      <Facts label="Settings" head={["Setting", "What it does", "When you leave it out"]} rows={[
        [<code key="1">USEQUERY_ENCRYPTION_KEY</code>, "32 random bytes in base64. Encrypts saved passwords", "Needed in production. In development a key is made for you"],
        [<code key="2">USEQUERY_DATA_DIR</code>, "The folder for accounts, connections, history and the sample database", <code key="d2">./.data</code>],
        [<code key="3">USEQUERY_SQLITE_DIR</code>, "The one folder whose SQLite files can be opened", <>A folder named <code>sqlite</code> in the data folder</>],
        [<code key="4">USEQUERY_ALLOW_PRIVATE_NETWORKS</code>, "Allows connections to localhost and private networks", "Yes in development, no in production"],
        [<code key="5">USEQUERY_ALLOW_SIGNUPS</code>, "Lets anyone who can open the page create an account", "Yes"],
        [<code key="6">USEQUERY_TRUST_PROXY</code>, <>Reads the visitor’s address from <code>X-Forwarded-For</code>. Only behind a proxy of yours that sets it</>, "No"],
        [<code key="7">USEQUERY_SECURE_COOKIES</code>, "Sends the session cookie over HTTPS only", "Yes in production"],
      ]} />
      <p>Write <code>true</code> or <code>1</code> for yes and <code>false</code> for no. Restart after a change.</p>
    </>,
  },
  {
    id: "key", title: "The encryption key",
    body: <>
      <Code title="Terminal">{`openssl rand -base64 32`}</Code>
      <p>If you change the key, saved passwords can’t be read any more. The connections stay, and each asks for its password once.</p>
    </>,
  },
  {
    id: "old-names", title: "Older names",
    body: <p>{BRAND.name} used to have another name. Settings that begin with <code>QUARRY_</code> still work, so an update doesn’t break anything. If both are set, the new name wins.</p>,
  },
];

export const account: Section[] = [
  {
    id: "appearance", title: "Theme",
    body: <p>Choose light, dark or the one your system uses, in <Link href="/settings">Settings</Link> or at the top of every page. It applies to this browser.</p>,
  },
  {
    id: "query-defaults", title: "Limits for new queries",
    body: <p>Under <strong>Playground</strong> in the settings, choose how many rows a query shows and how long it may take. You can still change both beside the <strong>Run</strong> button.</p>,
  },
  {
    id: "password", title: "Password and devices",
    body: <>
      <p>A password has at least 10 characters. Changing it signs out your other devices. <strong>Devices</strong> lists where you are signed in, and can sign out all the others.</p>
      <p>You stay signed in for 30 days. There is no email with a reset link, so keep the password somewhere safe.</p>
    </>,
  },
  {
    id: "activity", title: "Activity",
    body: <p>The security-related events of your account: sign-ins, also failed ones, connections you added, changed or deleted, exports, writes, and writes that were blocked. Look here if you think someone else used your account.</p>,
  },
];

export const limits: Section[] = [
  {
    id: "rows", title: "Rows and values",
    body: <Facts label="Limits on rows" head={["What", "Limit"]} rows={[
      ["Rows on a page in the Explorer", words(PAGE_SIZES)],
      ["Rows a query shows", words(ROW_LIMITS.map((n) => formatNumber(n)))],
      ["Rows in one export", "1,000,000"],
      ["Characters of a value in the grid", "1,000. Open the row for all of it"],
      ["Filters at once", "20"],
      ["Columns to sort by", "4"],
      ["Values in a chart", "5,000"],
    ]} />,
  },
  {
    id: "time", title: "Time",
    body: <Facts label="Limits on time" head={["What", "Limit"]} rows={[
      ["A query in the playground", "5, 30, 60 or 120 seconds, your choice"],
      ["The query of a chart", "30 seconds"],
      ["An idle connection to a database", "Closed after 5 minutes, opened again when needed"],
      ["Staying signed in", "30 days"],
    ]} />,
  },
  {
    id: "how-many", title: "How many",
    body: <Facts label="Limits on numbers" head={["What", "Limit"]} rows={[
      ["Saved connections per account", "50"],
      ["Connections opened to one database", "4 at a time, 3 for a SQLite file"],
      ["Queries kept in the history", "2,000, or 500 for databases on your own computer"],
      ["Requests for rows and queries", "120 queries a minute"],
      ["Exports", "6 a minute"],
      ["Sign-in attempts", "10 a minute"],
    ]} />,
  },
  {
    id: "size", title: "Size",
    body: <Facts label="Limits on size" head={["What", "Limit"]} rows={[
      ["A query", "200,000 characters"],
      ["A backup dropped into the browser", "200 MB"],
    ]} />,
  },
];

const label = (state: ConnectionState) => CONNECTION_STATES[state].label;
export const troubleshooting: Section[] = [
  {
    id: "messages", title: "Connection messages",
    body: <>
      <p>A failed test says what went wrong in one line, with an explanation below it. This is what usually helps:</p>
      <Facts label="Connection messages" head={["Message", "What to check"]} rows={[
        [label("auth_failed"), <>The username and password. In MySQL and MariaDB, also which addresses the user may connect from. In MongoDB, the <Doc to="mongodb" at="sign-in">sign-in database</Doc></>],
        [label("timeout"), "A firewall or an IP allow-list. Your host has to let the server’s address in"],
        [label("refused"), "The port, and that the database is running"],
        [label("host_not_found"), "The spelling of the host. An Atlas cluster that was paused or deleted disappears too"],
        [label("database_missing"), "The name of the database. If your user may see the others, they are offered as buttons"],
        [label("ssl_error"), <>Whether the server wants encryption. Try <strong>Require</strong>, or <strong>Prefer</strong> if it has none. With <strong>Verify</strong>, add its CA certificate</>],
        [label("blocked"), <>The address is private, and this copy doesn’t open those. <Doc to="connections" at="private-addresses">See why, and what to do</Doc></>],
        [label("wrong_engine"), "Nothing. Choose the button that switches to the right one"],
        [label("overloaded"), "Whether other programs use up the connections. Wait a moment, or cancel a running query"],
        [label("lost"), "Whether the database was restarted. Choose Reconnect"],
        [label("unsupported"), <>The version. <Doc to="databases" at="compare">These work</Doc></>],
        [label("file_missing"), <>That the SQLite file is still in <Doc to="sqlite">the folder</Doc></>],
        [label("file_unreadable"), "That it’s a SQLite file, isn’t encrypted, and may be read by the server"],
      ]} />
    </>,
  },
  {
    id: "helper", title: "The helper on your computer",
    body: <Facts label="Problems with the helper" head={["What you see", "What to do"]} rows={[
      ["The page keeps waiting for the helper", "Check that its window is still open, and that the browser and the helper are on the same computer"],
      ["The browser doesn’t let the page in", "Open the site settings beside the address, allow access to apps on this device or to the local network, and reload"],
      ["A helper is running for another page or with another code", <>Stop it with <strong>Ctrl C</strong> and start it with the command the page shows now</>],
      ["Nothing happens in Safari", "Use Chrome, Edge or Firefox"],
      ["Your database isn’t in the list", "It uses an unusual port. Type the port in the form below the list"],
      [label("locked"), "Enter the password again. The helper forgets it when it stops"],
      ["Windows stops the download", <>It doesn’t know who made the file. Choose <strong>More info</strong>, then <strong>Run anyway</strong></>],
    ]} />,
  },
  {
    id: "queries", title: "Queries",
    body: <Facts label="Problems with queries" head={["What you see", "What to do"]} rows={[
      ["This connection is read-only", <>The statement changes something. <Doc to="reading-and-writing" at="turn-on">Allow writes</Doc> if you mean it</>],
      ["The query ran past its time limit", <>Choose a longer limit beside <strong>Run</strong>, or use <strong>Explain</strong> to see what takes so long</>],
      ["A new table or column is missing", <>Choose <strong>Refresh</strong> on the Overview page</>],
      ["A MongoDB field is missing", <>It’s rare, so <Doc to="mongodb" at="fields">the sample didn’t have it</Doc>. You can still use it in a query</>],
      ["Too many requests", "Wait the number of seconds in the message"],
    ]} />,
  },
];
