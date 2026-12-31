import Link from "next/link";
import { Kbd } from "@/components/ui/kbd";
import chartDark from "@/features/landing/shots/chart-dark.webp";
import chartLight from "@/features/landing/shots/chart-light.webp";
import designerDark from "@/features/landing/shots/designer-dark.webp";
import designerLight from "@/features/landing/shots/designer-light.webp";
import explorerDark from "@/features/landing/shots/explorer-dark.webp";
import explorerLight from "@/features/landing/shots/explorer-light.webp";
import view3d from "@/features/landing/shots/view-3d.webp";
import viewDiagram from "@/features/landing/shots/view-diagram.webp";
import { BRAND } from "@/shared/brand";
import { FILTER_OPS, PAGE_SIZES } from "@/shared/browse";
import { AGGREGATES, BUCKETS, SCATTER_POINTS, SERIES_LIMIT } from "@/shared/chart";
import { formatNumber } from "@/shared/format";
import { ROW_LIMITS } from "@/shared/query";
import { JoinDemo } from "../figures/join-demo";
import { Screen } from "../figures/screen";
import { Doc, Facts, Step, Steps, type Section } from "../parts";
import overviewDark from "../shots/overview-dark.webp";
import overviewLight from "../shots/overview-light.webp";
import rowDark from "../shots/row-dark.webp";
import rowLight from "../shots/row-light.webp";

const words = (items: readonly (string | number)[], last = "or") => `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`;

export const overview: Section[] = [
  {
    id: "at-a-glance", title: "The database at a glance",
    body: <>
      <p>The first page you see after connecting. At the top are the version, the state of the connection, whether it’s encrypted, and whether your database user is able to write. Below that are the counts: tables, views, columns, relationships, indexes and size.</p>
      <Screen light={overviewLight} dark={overviewDark} alt="The Overview page of the sample database, with its counts and the cross-section." />
    </>,
  },
  {
    id: "cross-section", title: "The cross-section",
    body: <p>Every schema is a layer and every table is a block, drawn to scale. Switch between <strong>Size</strong> and <strong>Rows</strong>: a table that is wide in one and narrow in the other has very large or very small rows. Select a block to open the table.</p>,
  },
  {
    id: "lists", title: "Largest and most connected",
    body: <p>Two lists show where to look first: the largest tables, split into data and indexes, and the tables with the most relationships. The second list opens the diagram around that table.</p>,
  },
  {
    id: "schema-checks", title: "Schema checks",
    body: <>
      <p>{BRAND.name} looks at the structure for a few things that often cause trouble later:</p>
      <Facts label="Schema checks" head={["It finds", "Why it matters"]} rows={[
        ["Tables without a primary key", "There is no safe way to point at one row"],
        ["Foreign keys without an index", "Deleting or updating a parent row scans the whole child table"],
        ["Invalid indexes", "A concurrent build failed. The index costs writes but is never used"],
        ["Tables with no relationships", "Not a mistake by itself, but worth a look"],
      ]} />
      <p>Nothing is changed for you. Select a name to open that table.</p>
    </>,
  },
  {
    id: "other-databases", title: "Other databases on the server",
    body: <p>If your user can see other databases on the same server, they are listed at the bottom. Choosing one saves a second connection with the same user and opens it. For SQLite, these are the other files in the folder.</p>,
  },
];

export const explorer: Section[] = [
  {
    id: "find-a-table", title: "Find a table",
    body: <>
      <p>The tree on the left lists every schema with its tables and views. Type above it to narrow it down, or press <Kbd keys={["mod", "K"]} /> anywhere and type part of a name.</p>
      <Screen light={explorerLight} dark={explorerDark} alt="The orders table filtered to euros and sorted by total, with two rows selected." />
      <p>For a list you can sort by rows, size, columns, indexes or relations, open <strong>Tables</strong> in the sidebar.</p>
    </>,
  },
  {
    id: "tabs", title: "What the tabs show",
    body: <Facts label="Tabs of a table" head={["Tab", "What’s in it"]} rows={[
      ["Records", "The rows"],
      ["Structure", "Columns with their type, whether they can be empty, their default and comment"],
      ["Indexes", "Indexes and constraints, with their size and how often they were used if the database tells"],
      ["Relationships", "What this table points to, and what points to it"],
      ["Definition", <>The statement that creates it, or the query behind a view</>],
    ]} />,
  },
  {
    id: "sort-and-filter", title: "Sort, filter and search",
    body: <>
      <p>Select a column’s name to sort by it, once more to turn the order around, and once more to stop. Hold <strong>Shift</strong> to sort by up to four columns.</p>
      <p><strong>Filter</strong> adds a condition on one column. The choices depend on the column’s type:</p>
      <ul className="docs-tags">{Object.values(FILTER_OPS).map((op) => <li key={op.label}>{op.label}</li>)}</ul>
      <p>You can combine up to 20 conditions, and all of them have to be true. <strong>Search all columns</strong> looks for a text anywhere in the row, which takes longer on a large table.</p>
      <p>All of this runs in the database. The address in your browser changes with it, so a copied link opens the same view for you later. To see the query itself, choose <strong>View as SQL</strong>.</p>
    </>,
  },
  {
    id: "follow", title: "Open a row and follow its keys",
    body: <>
      <p>Double-click a cell to see its full value, with JSON laid out so that you can fold it. Select the row’s number to see all its columns below each other. Each foreign key there has a link: follow it, and the row it points at opens in the same panel. <strong>Back</strong> returns to where you were.</p>
      <Screen light={rowLight} dark={rowDark} alt="A row of the orders table opened in the panel on the right, with links to the rows it points at." />
    </>,
  },
  {
    id: "columns", title: "Arrange the columns",
    body: <p>Drag a column by its name to move it, and by its edge to make it wider. The <strong>Columns</strong> button hides the ones you don’t need. The arrangement is remembered for each table in this browser, and exports use it too.</p>,
  },
  {
    id: "export", title: "Copy and export",
    body: <>
      <p>Tick rows to copy them as CSV or JSON. To save more than one page, choose <strong>Export</strong>: it writes every row that matches your search and filters, up to one million, as a CSV or JSON file. MongoDB documents are exported in Extended JSON, which keeps their types.</p>
      <p>Values are exported as the database has them. Large numbers and exact decimals aren’t rounded.</p>
    </>,
  },
  {
    id: "large-tables", title: "On large tables",
    body: <>
      <p>A page has {words(PAGE_SIZES)} rows. In the normal order, the next page takes the same time however far you go. If you sort by another column or jump to a page number, the database has to skip rows, which gets slower the further you go. An index on the column you sort by helps.</p>
      <p>The number of rows is an estimate on large tables and is marked “about”. With a filter it’s exact, if counting finishes in time.</p>
    </>,
  },
];

export const relationships: Section[] = [
  {
    id: "views", title: "Five ways to look at it",
    body: <>
      <p>The diagram is drawn from the keys that are in the database, so there is nothing to draw or keep up to date.</p>
      <Screen light={viewDiagram} dark={viewDiagram} alt="The orders table selected in the diagram, with lines to the tables it connects to and a panel with its keys." />
      <Facts label="Views of the diagram" head={["View", "What it shows"]} rows={[
        ["Diagram", "Every table with its keys and the lines between them"],
        ["Schema map", "How many links there are between the schemas"],
        ["Dependencies", "Which tables rest on which, including views"],
        ["One table", "One table and everything one, two or three steps away"],
        ["3D", "A layer for each schema. Taller blocks hold more rows"],
      ]} />
    </>,
  },
  {
    id: "read-it", title: "Read the lines",
    body: <>
      <p>A line runs from the column that holds the key to the column it points at. Its ends say how many rows can be on each side:</p>
      <ul>
        <li>A fork means many, a single bar means one.</li>
        <li>A small circle means there may be none, because the column can be empty.</li>
      </ul>
      <p>Select a table or a line to see the details in a panel. Everything it isn’t connected to steps back.</p>
    </>,
  },
  {
    id: "tidy", title: "Make a large diagram readable",
    body: <ul>
      <li>Press <Kbd keys={["/"]} /> and type to find a table.</li>
      <li>Show all columns, keys only or names only. Large databases start with fewer.</li>
      <li>Hide tables one by one or a schema at a time.</li>
      <li>Drag tables where you want them. The places are remembered in this browser until you choose <strong>Reset to automatic layout</strong>.</li>
      <li>Above 60 tables, tables of one schema are grouped. You can switch that on or off in the <strong>…</strong> menu.</li>
    </ul>,
  },
  {
    id: "3d", title: "Turn it in 3D",
    body: <>
      <Screen light={view3d} dark={view3d} alt="The sample database in 3D: five schemas as stacked layers with a block for each table." />
      <p>Drag to turn, scroll to zoom. Lower layers are the ones that others build on.</p>
    </>,
  },
  {
    id: "take-it-along", title: "Use it in your own documents",
    body: <p>The <strong>…</strong> menu copies the diagram as Mermaid, or downloads it as a file. GitHub, GitLab, Notion and many wikis draw Mermaid by themselves.</p>,
  },
];

export const schemaDesigner: Section[] = [
  {
    id: "sketch", title: "Sketch a table",
    body: <>
      <p>The designer is a drawing board. Nothing on it reaches the database until you run the script it writes.</p>
      <Screen light={designerLight} dark={designerDark} alt="The Schema Designer with five tables and the relationships between them." />
      <Steps>
        <Step title="Bring in what you have"><p><strong>Bring in existing</strong> puts tables from the database on the canvas. They have a lock: you can add columns and relationships to them, but not change what is there.</p></Step>
        <Step title="Add a table"><p>Give it a name, then add columns with a type. A column can be required or unique, and have a default.</p></Step>
        <Step title="Link them"><p>Drag from the dot beside a column to the column it should point at. Select the line to choose what happens when the row it points at is deleted.</p></Step>
        <Step title="Choose SQL"><p>You get the statements for your kind of database. Copy them, or open them in the SQL Playground.</p></Step>
      </Steps>
    </>,
  },
  {
    id: "checks", title: "What it checks",
    body: <p>The designer finds problems before the database does: a table without a primary key, a foreign key whose type doesn’t match, a required column that needs a default for the rows that are already there. The button says how many things there are to fix, and each one leads to the table it’s about.</p>,
  },
  {
    id: "run", title: "Run the script",
    body: <p><strong>Open in SQL Playground</strong> puts the script in a new tab. Running it needs <Doc to="reading-and-writing" at="turn-on">writes to be allowed</Doc>, and it asks first. You can also copy it into the migration tool your project already uses.</p>,
  },
  {
    id: "drafts", title: "Your draft is kept",
    body: <p>There is one draft for each connection, saved in this browser as you go. <Kbd keys={["mod", "Z"]} /> undoes, also after you clear the canvas.</p>,
  },
  {
    id: "by-database", title: "By database",
    body: <ul>
      <li>PostgreSQL, MySQL and MariaDB get complete statements for tables, columns, keys and indexes.</li>
      <li>SQLite can’t add a foreign key to a column that is already there. Add a new column instead.</li>
      <li>For MongoDB, the script creates collections with validation rules and indexes. MongoDB doesn’t check references itself, so your application has to.</li>
    </ul>,
  },
];

export const sqlPlayground: Section[] = [
  {
    id: "write", title: "Write with completion",
    body: <>
      <p>The editor knows your tables, columns and keys. After <code>JOIN</code> it puts the tables that are linked by a foreign key first, and after <code>ON</code> it offers the whole condition.</p>
      <JoinDemo />
      <p>For MongoDB the same page is called <strong>Playground</strong>, and you <Doc to="mongodb" at="queries">write in the shell’s language</Doc>.</p>
    </>,
  },
  {
    id: "run", title: "Run a query",
    body: <>
      <p><strong>Run</strong>, or <Kbd keys={["mod", "↵"]} />, runs the statement the cursor is in. Select a part of the text to run only that. When there are several statements, <strong>Run all</strong> runs them one after another and stops at the first error.</p>
      <p>You can cancel a query while it runs. It’s stopped in the database too, not just in the page.</p>
      <p>Beside the button you choose the most rows to show ({words(ROW_LIMITS.map(String))}) and the time limit (5, 30, 60 or 120 seconds). If there were more rows, the result says so.</p>
    </>,
  },
  {
    id: "errors", title: "When something is wrong",
    body: <p>The message appears below, and the place is underlined in the editor. Select <strong>Line 3, column 12</strong> in the message to jump there. If the database gave a hint, it’s shown as well.</p>,
  },
  {
    id: "explain", title: "Explain a query",
    body: <p><strong>Explain</strong> shows how the database would run the query, without running it. Steps that read a whole table are coloured. On a large table, those are where an index can help.</p>,
  },
  {
    id: "results", title: "Use the result",
    body: <ul>
      <li>Sort it by any column, and double-click a cell to see its full value.</li>
      <li><strong>Copy</strong> it for a spreadsheet, as CSV or as JSON. If you tick rows, only those are copied.</li>
      <li><strong>Export</strong> it as a CSV or JSON file.</li>
      <li><strong>Chart</strong> opens it in <Doc to="charts" at="from-a-query">Data Visualization</Doc>.</li>
    </ul>,
  },
  {
    id: "tabs", title: "Tabs and saved queries",
    body: <p>Open as many tabs as you like. They are still there when you come back, and double-clicking a name changes it. <Kbd keys={["mod", "S"]} /> saves a query to the connection, where it’s <Doc to="query-history" at="saved">easy to find again</Doc>.</p>,
  },
  {
    id: "change-data", title: "Change data",
    body: <p>A connection is read-only until you <Doc to="reading-and-writing" at="turn-on">allow writes</Doc>. After that, a statement that changes something asks first, and one that removes a lot is marked as destructive.</p>,
  },
];

export const charts: Section[] = [
  {
    id: "from-a-table", title: "Chart a table",
    body: <>
      <p>Choose a table, or one of the suggestions made from your schema. Pick a type, what goes <strong>Across</strong>, and the <strong>Value</strong>. The chart follows as you change things.</p>
      <Screen light={chartLight} dark={chartDark} alt="A bar chart of order totals by month, split by currency." />
      <Facts label="Types of chart" head={["Type", "Good for"]} rows={[
        ["Bar", "Comparing categories"],
        ["Line and area", "Change over time"],
        ["Pie and donut", "Parts of a whole. They take a count or a sum"],
        ["Scatter", "How two numbers relate"],
        ["Histogram", "How one number is spread"],
      ]} />
    </>,
  },
  {
    id: "values", title: "Values and groups",
    body: <>
      <p>A value can be a {words(Object.values(AGGREGATES).map((a) => a.toLowerCase()))}. <strong>Split by</strong> draws one series for each value of a second column.</p>
      <p>With a date across, choose the step: {words(BUCKETS)}. For categories, choose how many of the largest to show.</p>
    </>,
  },
  {
    id: "from-a-query", title: "Chart a query",
    body: <p>Run anything in the <Doc to="sql-playground">SQL Playground</Doc> and choose <strong>Chart</strong> above the result. It needs at least one column with numbers and one more to place them by.</p>,
  },
  {
    id: "behind-it", title: "See what is behind it",
    body: <p>Switch to <strong>Table</strong> for the exact values, or to <strong>SQL</strong> for the query that made them. The grouping happens in the database, so a chart of a million rows doesn’t load a million rows. <strong>Export</strong> saves a PNG image or a CSV file.</p>,
  },
  {
    id: "how-much", title: "How much fits",
    body: <p>A chart draws up to 5,000 values and says when there were more. Large scatter charts show {formatNumber(SCATTER_POINTS)} points. With many groups, the {SERIES_LIMIT} largest keep their own colour and the rest become “Other”.</p>,
  },
];

export const queryHistory: Section[] = [
  {
    id: "saved", title: "Save a query",
    body: <p>In the SQL Playground, choose <strong>Save</strong> or press <Kbd keys={["mod", "S"]} />, and give it a name. Saved queries belong to one connection. They are under <strong>Saved</strong> in the panel beside the editor, and one click opens them in a tab.</p>,
  },
  {
    id: "history", title: "Find an earlier query",
    body: <>
      <p><Link href="/history">Query History</Link> lists what you ran, newest first, with the time it took, the number of rows and what went wrong. Search the text, or show one connection or only the failed ones. Open an entry to copy it or to run it again.</p>
      <p>The panel beside the editor has the last 40 for the current connection under <strong>Recent</strong>.</p>
    </>,
  },
  {
    id: "what-is-stored", title: "What is stored",
    body: <p>The text of your latest 2,000 queries, never their results. Passwords inside a query are masked. <strong>Clear history</strong> removes the list for one connection or for all, and leaves saved queries alone. For <Doc to="local-databases" at="where-kept">databases on your own computer</Doc>, the history stays in your browser.</p>,
  },
];

const key = (...keys: string[]) => <Kbd key={keys.join()} keys={keys} />;
export const shortcuts: Section[] = [
  {
    id: "everywhere", title: "Everywhere",
    body: <>
      <Facts label="Shortcuts that work everywhere" head={["Press", "To"]} rows={[
        [key("mod", "K"), "Search tables, columns, pages and commands"],
        [key("mod", "B"), "Show or hide the sidebar"],
        [key("Esc"), "Close what is open"],
      ]} />
      <p>In the documentation, {key("mod", "K")} searches these pages.</p>
    </>,
  },
  {
    id: "grid", title: "In a table of rows",
    body: <Facts label="Shortcuts in the grid" head={["Press", "To"]} rows={[
      [key("↑", "↓", "←", "→"), "Move from cell to cell"],
      [key("Page Up", "Page Down"), "Move a screen up or down"],
      [key("Home", "End"), "Go to the first or last column"],
      [key("mod", "Home"), "Go to the first row"],
      [key("mod", "End"), "Go to the last row of the page"],
      [key("↵"), "Open the cell"],
      [key("Space"), "Select the row"],
      [key("mod", "C"), "Copy the cell’s value"],
      [key("Shift"), "Held while you select a column’s name: sort by that one too"],
    ]} />,
  },
  {
    id: "playground", title: "In the SQL Playground",
    body: <Facts label="Shortcuts in the editor" head={["Press", "To"]} rows={[
      [key("mod", "↵"), "Run the statement at the cursor, or the selected text"],
      [key("mod", "S"), "Save the query"],
      [key("Ctrl", "Space"), "Show suggestions"],
    ]} />,
  },
  {
    id: "diagram", title: "In Relationships",
    body: <Facts label="Shortcuts in the diagram" head={["Press", "To"]} rows={[
      [key("/"), "Find a table"],
      [key("Tab"), "Go to the next table"],
      [key("↵"), "Select it and show its details"],
      [key("Esc"), "Close the details"],
    ]} />,
  },
  {
    id: "designer", title: "In the Schema Designer",
    body: <Facts label="Shortcuts in the designer" head={["Press", "To"]} rows={[
      [key("mod", "Z"), "Undo"],
      [key("mod", "⇧", "Z"), "Redo"],
      [key("Delete"), "Take the selected table or relationship off the canvas"],
      [key("Esc"), "Close the panel"],
    ]} />,
  },
];
