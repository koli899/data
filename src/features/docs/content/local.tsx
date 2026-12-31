import Link from "next/link";
import { STARTERS, type StarterId } from "@/features/connections/starters";
import { EXTENSIONS } from "@/local/backup";
import { BRAND } from "@/shared/brand";
import { CONNECTION_STATES } from "@/shared/connection";
import { HELPER_PORTS } from "@/shared/local";
import { ConnectFlow } from "../figures/connect-flow";
import { HelperCommand } from "../figures/helper-command";
import { Screen } from "../figures/screen";
import { Code, Doc, Facts, Note, Specs, Step, Steps, type Section } from "../parts";
import backupDark from "../shots/backup-dark.webp";
import backupLight from "../shots/backup-light.webp";
import computerDark from "../shots/computer-dark.webp";
import computerLight from "../shots/computer-light.webp";
import foundDark from "../shots/found-dark.webp";
import foundLight from "../shots/found-light.webp";
import pasteDark from "../shots/paste-dark.webp";
import pasteLight from "../shots/paste-light.webp";

const COMPUTER = "/connections?new=1&how=computer", STRUCTURE = "/connections?new=1&how=structure", BACKUP = "/connections?new=1&how=backup";
const LIVE = "PostgreSQL, MySQL, MariaDB and MongoDB";

/** Where the helper looks. A test compares this with the helper itself. */
export const FOUND_ON = { "PostgreSQL": [5432, 5433, 5434, 55432], "MySQL and MariaDB": [3306, 3307, 3308, 53306, 53307], "MongoDB": [27017, 27018, 57017] };

export const localDatabases: Section[] = [
  {
    id: "why", title: "Why it’s different",
    body: <>
      <p>Your database runs on your own computer. {BRAND.name} is a website, and a website can’t look inside your computer. So <code>localhost</code> doesn’t work in the normal form.</p>
      <p>There are three ways around that. In all three, your data stays on your computer. It never goes to the {BRAND.name} server.</p>
      <ConnectFlow start="helper" />
      <Note title="Running your own copy on this computer?"><p>Then you don’t need this section. <Doc to="connections">Add a connection</Doc> with <code>localhost</code> as the host.</p></Note>
    </>,
  },
  {
    id: "ways", title: "The three ways",
    body: <>
      <Facts label="The three ways to open a local database" head={["Choose", "What it is", "Works with"]} rows={[
        [<Doc key="h" to="on-this-computer">On this computer</Doc>, "You start a small program, the helper. It connects this page to your live database", LIVE],
        [<Doc key="s" to="paste-structure">Paste the structure</Doc>, "You run one query and paste the result. You get the tables and the diagram", "PostgreSQL"],
        [<Doc key="b" to="drop-backup">Drop a backup</Doc>, "You drag a backup file into the browser. You get a copy with all rows", "PostgreSQL"],
      ]} />
      <p>All three are on the <Link href="/connections?new=1">New connection</Link> form, next to <strong>By address</strong>.</p>
    </>,
  },
  {
    id: "choose", title: "Which one should I take?",
    body: <ul>
      <li><strong>I want to work with my database.</strong> Take <Doc to="on-this-computer">On this computer</Doc>. It’s the only one that shows changes as they happen.</li>
      <li><strong>I only want to see the diagram.</strong> Take <Doc to="paste-structure">Paste the structure</Doc>. Nothing to install, and no rows are read.</li>
      <li><strong>I have a backup file, but no database running.</strong> Take <Doc to="drop-backup">Drop a backup</Doc>.</li>
      <li><strong>I have MySQL, MariaDB or MongoDB.</strong> Take <Doc to="on-this-computer">On this computer</Doc>. The other two only know PostgreSQL.</li>
    </ul>,
  },
  {
    id: "compare", title: "What works in each",
    body: <Facts label="What works in each way" head={["", "On this computer", "Paste the structure", "Drop a backup"]} rows={[
      ["Tables, keys and the diagram", "Yes", "Yes", "Yes"],
      ["Rows, filters and exports", "Yes", "No", "Yes"],
      ["Queries and charts", "Yes", "No", "Yes"],
      ["Schema Designer", "Yes", "Yes", "Yes"],
      ["Changing data", <Doc key="w" to="helper-rules" at="writes">When you allow it</Doc>, "No", "No"],
      ["Shows later changes", "Yes", "No, paste again", "No, drop a new backup"],
      ["What you install", "Nothing. You start the helper each time", "Nothing", "Nothing"],
    ]} />,
  },
  {
    id: "sqlite", title: "SQLite on your computer",
    body: <p>None of the three opens a SQLite file. <Doc to="self-hosting" at="try-it">Run {BRAND.name} on your own computer</Doc> instead, and <Doc to="sqlite">put the file in its folder</Doc>.</p>,
  },
  {
    id: "where-kept", title: "Where these connections are kept",
    body: <>
      <p>In the browser that made them, not on the server. This means:</p>
      <ul>
        <li>You don’t see them in another browser or on another computer.</li>
        <li>Clearing the site’s data removes them, with their history and saved queries. Signing out doesn’t.</li>
        <li>On a shared computer, delete them before you leave.</li>
      </ul>
    </>,
  },
];

export const onThisComputer: Section[] = [
  {
    id: "before", title: "Before you start",
    body: <Specs items={[
      ["Databases", LIVE],
      ["Your computer", "Windows, Mac or Linux. Not a phone or a tablet"],
      ["Your browser", "Chrome, Edge or Firefox. Safari can block it"],
      ["Your database", "It’s running, on the same computer as the browser"],
    ]} />,
  },
  {
    id: "start", title: "Start the helper",
    body: <>
      <p>The helper is a small program. It sits between this website and your database, on your computer.</p>
      <Steps>
        <Step title="Open the page"><p>Choose <Link href={COMPUTER}>New connection, then On this computer</Link>.</p></Step>
        <Step title="Choose what your computer has"><p>Node.js, {STARTERS.map((s) => s.label).join(", ")}, or <strong>None of these</strong>. It doesn’t matter what your project is written in. <Doc to="helper-commands">See the command for each one</Doc>.</p></Step>
        <Step title="Copy the command and run it"><p>Paste it into a terminal, or into PowerShell on Windows. When it says this, it works:</p>
          <Code title="Terminal">{`The helper is running. Go back to https://usequery.example.com

Only that page can use it, and only with your code.
It only reads. Passwords are kept in memory and forgotten when you stop it.
Keep this window open. Press Ctrl+C to stop.`}</Code></Step>
        <Step title="Go back to the page"><p>It notices the helper by itself. If there is a button <strong>Connect to the helper</strong>, choose it, and choose <strong>Allow</strong> when your browser asks.</p></Step>
      </Steps>
      <Screen light={computerLight} dark={computerDark} alt="On this computer: a choice of languages and the command to copy." />
      <Note warn title="Copy the command from your own page"><p>It has a private code in it. Don’t send it to anyone, and don’t run one that somebody sent you.</p></Note>
    </>,
  },
  {
    id: "choose", title: "Choose your database",
    body: <>
      <p>The page now lists the databases that the helper found. Choose one, enter the username, the password and the name of the database, and choose <strong>Connect</strong>.</p>
      <Screen light={foundLight} dark={foundDark} alt="The helper is running, with a list of the databases it found and the form below it." />
      <p>Not sure what to enter? These are the usual ones:</p>
      <Facts label="What to enter for each database" head={["Database", "Username", "Password", "Database name"]} rows={[
        ["PostgreSQL", <><code>postgres</code>. With Homebrew or Postgres.app, your name on this computer</>, "The one you chose when you installed it. With Homebrew or Postgres.app there is none", <>The name of yours. <code>postgres</code> always exists</>],
        ["MySQL, MariaDB", <code key="r">root</code>, "The one you chose. With XAMPP there is none, so leave it empty", "The name you see in phpMyAdmin or MySQL Workbench"],
        ["MongoDB", "Leave it empty, unless you made users", "Leave it empty, unless you made users", <>Leave it empty and choose <strong>Test connection</strong> to get a list</>],
      ]} />
    </>,
    more: [
      {
        id: "linux-passwords", title: "On Linux, when the password is refused",
        body: <>
          <p>On Linux, the main user of a database often has no password and only works from the terminal. For PostgreSQL, give it one:</p>
          <Code title="Terminal">{`sudo -u postgres psql -c '\\password'`}</Code>
          <p>For MySQL and MariaDB, don’t use <code>root</code>. <Doc to="mysql" at="read-only-user">Make a user</Doc> for {BRAND.name}.</p>
        </>,
      },
      {
        id: "not-found", title: "When your database isn’t in the list",
        body: <>
          <p>The helper looks at the usual ports. If yours uses another one, type the port in the form below the list.</p>
          <Facts label="Ports where the helper looks" head={["Database", "Ports"]} rows={Object.entries(FOUND_ON).map(([name, ports]) => [name, ports.join(", ")])} />
        </>,
      },
      {
        id: "docker", title: "When it runs in Docker",
        body: <>
          <p>The container has to share its port with your computer. Start it with <code>-p</code>, or with <code>ports</code> in Docker Compose:</p>
          <Code title="Terminal">{`docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=choose-a-long-password postgres`}</Code>
          <p>Is it running already? <code>docker ps</code> shows the port. <code>0.0.0.0:5432-{">"}5432/tcp</code> means that it’s shared. Only <code>5432/tcp</code> means that it isn’t.</p>
        </>,
      },
    ],
  },
  {
    id: "next-time", title: "The next time",
    body: <>
      <p>The connection stays in your list. Start the helper again with the same command, open the connection, and enter the password once more. The helper never saves passwords.</p>
      <p>If the command says that a file wasn’t found, {BRAND.name} was updated. Copy the command from the page again.</p>
    </>,
  },
  {
    id: "messages", title: "When it doesn’t start",
    body: <>
      <Facts label="Messages in the terminal" head={["The terminal says", "What to do"]} rows={[
        ["The code is missing, or isn’t complete", "Copy the whole command with the Copy button"],
        [`Ports ${HELPER_PORTS.join(", ")} are all in use`, "The helper is already running in another window. Use that one, or close it"],
        ["The helper needs Node.js 20.19 or later", <>Update Node.js, or <Doc to="helper-commands">choose another language</Doc></>],
        ["Command not found", "This computer doesn’t have that language. Choose another one"],
        ["This website has no helper for this computer", "Use a computer with Windows, Mac or Linux on a usual 64-bit chip"],
      ]} />
      <p>If the helper runs but the page doesn’t see it, look at <Doc to="troubleshooting" at="helper">these fixes</Doc>. The label <strong>{CONNECTION_STATES.locked.label}</strong> on a connection only means that the helper was restarted.</p>
    </>,
  },
];

/** What to know about each language besides what it needs. The rest is the same for all of them. */
const LANGUAGES: Record<StarterId, { check: string; onWindows?: string; about: string }> = {
  python: { check: "python3 --version", onWindows: "python --version", about: "Python reads a short program from this website and runs it. You don’t need pip, and nothing is added to your project." },
  java: { check: "javac --version", about: "It has to be a JDK. A JRE can only run finished programs. Java compiles and runs the file in one go." },
  csharp: { check: "dotnet --version", about: "It has to be the SDK. The runtime alone isn’t enough. There is no project to create." },
  go: { check: "go version", about: "Go compiles the file and runs it. You don’t need a module or a go.mod file." },
  rust: { check: "rustc --version", about: "The command compiles the program and then starts it. You don’t need Cargo." },
  php: { check: "php --version", about: "PHP reads a short program from this website and runs it. You don’t need a web server or Composer." },
  ruby: { check: "ruby --version", about: "Ruby reads a short program from this website and runs it. You don’t need any gems." },
};
/** These save a file with curl first. */
const WITH_CURL: readonly StarterId[] = ["java", "csharp", "go", "rust"];

/** A break inside --version would make it look like something else. */
const Check = ({ children }: { children: string }) => <code className="whitespace-nowrap">{children}</code>;

export const helperCommands: Section[] = [
  {
    id: "use", title: "How to use this page",
    body: <>
      <p>Find a language that your computer already has. All of them start the same helper, so take the one you know best.</p>
      <p>The commands here are complete except for the code. Yours is private, so only the app shows it. Choose <Link href={COMPUTER}>New connection, then On this computer</Link>, and copy the command from there.</p>
      <Facts label="The parts of a command" head={["Part", "What it means"]} rows={[
        [<code key="c">YOUR-CODE</code>, "Your private code. The helper answers only a page that knows it"],
        [<code key="s">--site</code>, "The address of this website. The helper answers no other site"],
        [<code key="w">--allow-writes</code>, <>Optional. Lets you change data. <Doc to="helper-rules" at="writes">How it works</Doc></>],
        [<code key="n">--network</code>, <>Optional. Also opens databases on other computers in your network. <Doc to="helper-rules" at="network">How it works</Doc></>],
      ]} />
    </>,
  },
  {
    id: "node", title: "Node.js",
    body: <>
      <p>The usual choice, and the smallest download. Needs Node.js 20.19 or later. To check, run <Check>node --version</Check>.</p>
      <HelperCommand choice="node" />
      <p><code>npx</code> comes with Node.js. It gets the helper from this website and starts it. Nothing is added to your project.</p>
    </>,
  },
  ...STARTERS.map(({ id, label, needs }): Section => {
    const { check, onWindows, about } = LANGUAGES[id];
    return {
      id, title: label,
      body: <>
        <p>Needs {needs}{WITH_CURL.includes(id) && ", and on Linux also curl"}. To check, run <Check>{check}</Check>{onWindows && <>, or <Check>{onWindows}</Check> on Windows</>}.</p>
        <HelperCommand choice={id} />
        <p>{about}</p>
      </>,
    };
  }),
  {
    id: "none", title: "None of these",
    body: <>
      <p>Download the helper as one file. It needs nothing else.</p>
      <Steps>
        <Step title="Download it"><p>On the <Link href={COMPUTER}>On this computer</Link> page, choose <strong>None of these</strong>, choose your system, and choose <strong>Download</strong>. It’s about 100 MB for Windows and 45 MB for the others.</p></Step>
        <Step title="Start it"><p>On Windows, open the file with a double click. On a Mac or Linux, run the command below.</p></Step>
      </Steps>
      <HelperCommand choice="none" />
      <Note title="Windows may stop the file"><p>Windows doesn’t know who made it. To open it anyway, choose <strong>More info</strong>, then <strong>Run anyway</strong>.</p></Note>
    </>,
  },
  {
    id: "first-time", title: "What happens the first time",
    body: <>
      <p>Except with Node.js, the command first gets the helper for your system. That is 40 to 100 MB, and it happens only once:</p>
      <Code title="Terminal">{`Getting the helper (47 MB). This happens only the first time.
Unpacking the helper. This happens only the first time.`}</Code>
      <p>After that it starts at once. <Doc to="helper-rules" at="remove">Here is where the files are</Doc>, if you want to remove them.</p>
      <Note title="Only Node.js on the page?"><p>Then this copy of {BRAND.name} was built without the downloads, and the other languages don’t work. The person who runs it can <Doc to="self-hosting" at="helper-downloads">add them</Doc>.</p></Note>
    </>,
  },
];

export const helperRules: Section[] = [
  {
    id: "default", title: "What it does on its own",
    body: <>
      <p>Without any options, the helper is careful:</p>
      <ul>
        <li>It only <strong>reads</strong>. It can’t change or delete anything.</li>
        <li>It only opens databases on <strong>this computer</strong>.</li>
        <li>It keeps passwords <strong>in memory</strong>, and forgets them when it stops.</li>
      </ul>
    </>,
  },
  {
    id: "writes", title: "Let it change data",
    body: <>
      <p>You have to say yes in three places, so that nothing changes by accident.</p>
      <Steps>
        <Step title="Start the helper with --allow-writes"><p>Tick <strong>Let it change data too</strong> above the command, or add the option to the end yourself. If the helper is already running, stop it first.</p></Step>
        <Step title="Turn it on for the connection"><p>Edit the connection, open <strong>More options</strong> and turn on <strong>Allow writes</strong>.</p></Step>
        <Step title="Confirm each change"><p>{BRAND.name} asks you before every statement that changes something.</p></Step>
      </Steps>
      <Code title="At the end of the command">{`YOUR-CODE --site https://usequery.example.com --allow-writes`}</Code>
      <p>Read <Doc to="reading-and-writing">Reading and writing</Doc> before you use it. There is no undo.</p>
    </>,
  },
  {
    id: "network", title: "Open databases on other computers",
    body: <>
      <p>With <code>--network</code>, the helper also connects to other computers that yours can reach. For example a server in your office, or one behind a VPN.</p>
      <Code title="At the end of the command">{`YOUR-CODE --site https://usequery.example.com --network`}</Code>
      <p>The list only shows databases on your own computer. For another one, type its address in the form.</p>
    </>,
  },
  {
    id: "safety", title: "Who can use it",
    body: <>
      <p>Only you, from this website, on this computer:</p>
      <ul>
        <li>It listens on <code>127.0.0.1</code>, on port {HELPER_PORTS[0]}, {HELPER_PORTS[1]} or {HELPER_PORTS[2]}. Other computers can’t connect to it.</li>
        <li>It answers only the website after <code>--site</code>, and only with your code.</li>
        <li>Your rows go straight from the helper to your browser. They don’t pass through the {BRAND.name} server.</li>
      </ul>
      <Note warn title="Only run it for a website you trust"><p>While the helper runs, that website can read the databases you open with it.</p></Note>
    </>,
  },
  {
    id: "stop", title: "Stop it",
    body: <p>Press <strong>Ctrl C</strong> in its window, or close the window. On a Mac it’s Control, not Command. Your connections stay in the list, but they don’t open until you start the helper again.</p>,
  },
  {
    id: "remove", title: "Remove it",
    body: <>
      <p>The helper isn’t installed, so there is nothing to uninstall. It only leaves its files in a folder, which you can delete when it isn’t running:</p>
      <Facts label="Where the files are" head={["System", "Folder"]} rows={[
        ["Windows", <><code>%LOCALAPPDATA%\usequery-connect</code>. With Java, C#, Go and Rust also <code>usequery-connect</code> files in <code>%TEMP%</code></>],
        ["Mac and Linux", <code key="m">~/.cache/usequery-connect</code>],
      ]} />
      <p>With Node.js there is no such folder. <code>npx</code> keeps the package in its own cache.</p>
    </>,
  },
];

export const pasteStructure: Section[] = [
  {
    id: "what", title: "What you get",
    body: <>
      <p>You run one query in your own tool and paste the answer here. {BRAND.name} draws your database from it. It never connects to anything.</p>
      <p>This works with <strong>PostgreSQL</strong>, on your computer or anywhere else. It’s also handy when you may not connect other programs to a database.</p>
    </>,
  },
  {
    id: "steps", title: "Step by step",
    body: <>
      <Steps>
        <Step title="Copy the query"><p>Choose <Link href={STRUCTURE}>New connection, then Paste the structure</Link>, and choose <strong>Copy query</strong>.</p></Step>
        <Step title="Run it in your database"><p>Use the tool you always use. The answer is a single cell with a long text in it.</p></Step>
        <Step title="Copy the answer"><p>Copy all of that cell. It begins with <code>{"{"}</code> and ends with <code>{"}"}</code>. Quotes around it are fine.</p></Step>
        <Step title="Paste it"><p>Paste it into the box, or save it as a file and choose <strong>Choose a file instead</strong>. You see how many tables were found.</p></Step>
        <Step title="Open the diagram"><p>Give it a name and choose <strong>Open the diagram</strong>.</p></Step>
      </Steps>
      <Screen light={pasteLight} dark={pasteDark} alt="Paste the structure: the query to copy and the box for the result." />
    </>,
  },
  {
    id: "tools", title: "In your tool",
    body: <Facts label="How to run the query in each tool" head={["Tool", "How"]} rows={[
      ["pgAdmin", "Open the Query Tool, paste the query and run it. Select the cell in the result and copy it"],
      ["DBeaver", "Open an SQL editor, paste the query and run it. Select the cell and copy it"],
      ["Your host’s website", "If it has an SQL editor, run the query there and copy the cell"],
      ["psql", <>Paste the query, but end it with <code>\g structure.txt</code> instead of the semicolon. Then choose that file</>],
    ]} />,
    more: [
      {
        id: "psql", title: "With psql in one line",
        body: <>
          <p>Save the query as <code>structure.sql</code> and run this. It makes <code>structure.txt</code>, which you choose on the page:</p>
          <Code title="Terminal">{`psql your-database -At -f structure.sql -o structure.txt`}</Code>
        </>,
      },
    ],
  },
  {
    id: "inside", title: "What is in the answer",
    body: <>
      <ul>
        <li>The names and types of your tables and columns.</li>
        <li>Keys, relationships, indexes and checks.</li>
        <li>Comments, default values and the SQL of your views.</li>
        <li>The size of each table, and about how many rows it has.</li>
      </ul>
      <p><strong>There are no rows in it, and no passwords.</strong> What you paste stays in this browser. It isn’t sent to the server.</p>
    </>,
  },
  {
    id: "after", title: "What you can do with it",
    body: <>
      <p>The <Doc to="overview">Overview</Doc>, the <Doc to="relationships">diagram</Doc>, the structure of every table and the <Doc to="schema-designer">Schema Designer</Doc> work. Rows, queries and charts don’t, because there are no rows here.</p>
      <p>When your tables change, paste the structure again. It becomes a new connection, and you can delete the old one.</p>
    </>,
  },
  {
    id: "messages", title: "When it doesn’t work",
    body: <Facts label="Messages when pasting" head={["The page says", "What to do"]} rows={[
      ["This is the query itself", "You pasted the query. Run it first, then paste the answer"],
      ["The result is cut off or changed", "Your tool shortened the text. Save it to a file and choose that"],
      ["This isn’t the result of the query above", "Copy the query again and run it without changes"],
      ["This database has no tables that your user can see", "Check that you’re in the right database, and that your user may see its tables"],
    ]} />,
  },
];

export const dropBackup: Section[] = [
  {
    id: "what", title: "What you get",
    body: <>
      <p>You drag a backup file into the page. A real PostgreSQL starts <strong>inside your browser</strong> and loads it. You can then browse the rows, run queries and make charts.</p>
      <p>It’s a copy, so nothing can happen to the original. The file isn’t uploaded.</p>
    </>,
  },
  {
    id: "steps", title: "Step by step",
    body: <>
      <Steps>
        <Step title="Make a backup"><p>Skip this if you already have a file.</p>
          <Code title="Terminal">{`pg_dump your-database > backup.sql`}</Code></Step>
        <Step title="Open the page"><p>Choose <Link href={BACKUP}>New connection, then Drop a backup</Link>.</p></Step>
        <Step title="Drag the file into the box"><p>Let go when the box turns green. You can also choose <strong>Choose a file</strong>.</p></Step>
        <Step title="Wait until it’s loaded"><p>A small file takes seconds, a large one minutes. Keep the page open. Then the copy opens by itself.</p></Step>
      </Steps>
      <Screen light={backupLight} dark={backupDark} alt="Drop a backup: a box to drag the file into, and a button to choose one." />
    </>,
  },
  {
    id: "make", title: "Other ways to make a backup",
    body: <>
      <p>From a database in Docker. Put in the names of your container, user and database:</p>
      <Code title="Terminal">{`docker exec my-container pg_dump -U postgres shop > backup.sql`}</Code>
      <p>From a database somewhere else, with its connection URL:</p>
      <Code title="Terminal">{`pg_dump "postgresql://user@db.example.com:5432/shop" > backup.sql`}</Code>
      <p>On a Mac or Linux, compressed. That makes the file a lot smaller:</p>
      <Code title="Terminal">{`pg_dump shop | gzip > backup.sql.gz`}</Code>
      <p>Without the rows of one large table:</p>
      <Code title="Terminal">{`pg_dump --exclude-table-data=public.logs shop > backup.sql`}</Code>
      <p>In pgAdmin, right-click the database, choose <strong>Backup</strong>, and set <strong>Format</strong> to <strong>Plain</strong>.</p>
    </>,
  },
  {
    id: "files", title: "Which files work",
    body: <>
      <Facts label="Files that can and can’t be opened" head={["File", "Works?", "What to do"]} rows={[
        [<><code>.sql</code> from pg_dump</>, "Yes", "Drop it"],
        [<><code>.sql.gz</code></>, "Yes", "Drop it. You don’t have to unpack it"],
        ["More than 200 MB when unpacked", "No", "Leave out the rows of large tables, as shown above"],
        ["PostgreSQL’s custom format", "No", <>Turn it into SQL: <code>pg_restore -f backup.sql your-file</code></>],
        ["All databases, from pg_dumpall", "No", "Make a backup of one database"],
        [<code key="z">.zip</code>, "No", <>Unpack it and drop the <code>.sql</code> file</>],
        ["MySQL or MariaDB backup", "No", <>Open the live database with <Doc to="on-this-computer">the helper</Doc></>],
        ["SQLite file", "No", <><Doc to="local-databases" at="sqlite">See what to do</Doc></>],
      ]} />
    </>,
  },
  {
    id: "left-out", title: "When something is left out",
    body: <>
      <p>Sometimes a few statements can’t run in the browser. The page then lists them with the reason, and you decide whether to open the copy anyway. Owners and permissions are always skipped, because a copy has only one user.</p>
      <p>These extensions work: {EXTENSIONS.map((name, i) => <span key={name}>{i > 0 && ", "}<code>{name}</code></span>)}. Tables that need another one, such as PostGIS or pgvector, are left out.</p>
    </>,
  },
  {
    id: "after", title: "Good to know",
    body: <ul>
      <li>The copy can only be read. To change data, use <Doc to="on-this-computer">the live database</Doc>.</li>
      <li>It stays in this browser until you delete the connection or clear the site’s data.</li>
      <li>It doesn’t follow the original. For newer rows, make a new backup and drop it. That becomes a new connection.</li>
      <li>After a few minutes without use, the copy goes to sleep. Opening it again takes a moment.</li>
    </ul>,
  },
];
