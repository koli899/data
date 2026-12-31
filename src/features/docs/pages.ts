import type { EngineId } from "@/shared/metadata";

/**
 * Every page of the documentation, in reading order. The sidebar, the map on the front page, search and the
 * links to the previous and next page all come from this list. What a page says is in "content", by the same name.
 */
export const GROUPS = [
  {
    id: "start", title: "Get started", color: "var(--series-3)",
    pages: [
      { slug: "quick-start", title: "Quick start", about: "Create an account, open a database and look around." },
      { slug: "how-it-works", title: "How it works", about: "What happens between your browser, the server and your database." },
      { slug: "connections", title: "Add a connection", about: "Paste a URL, choose how it is encrypted and test it before you save." },
    ],
  },
  {
    id: "databases", title: "Databases", color: "var(--series-1)",
    pages: [
      { slug: "databases", title: "Supported databases", about: "What works today, from which version, and how the engines differ." },
      { slug: "postgresql", title: "PostgreSQL", about: "Connect to PostgreSQL and make a user that can only read." },
      { slug: "mysql", title: "MySQL", about: "Connect to MySQL, where a schema and a database are the same thing." },
      { slug: "mariadb", title: "MariaDB", about: "Connect to MariaDB, also when your host calls it MySQL." },
      { slug: "mongodb", title: "MongoDB", about: "Connect to a server, a replica set or Atlas, and query in the shell’s own language." },
      { slug: "sqlite", title: "SQLite", about: "Open a database file from the server’s folder." },
    ],
  },
  {
    id: "local", title: "On your computer", color: "var(--series-5)",
    pages: [
      { slug: "local-databases", title: "Three ways in", about: "A database on your own computer needs a different way in. Pick the one that suits you." },
      { slug: "on-this-computer", title: "On this computer", about: "Connect to a live database on your computer, step by step." },
      { slug: "helper-commands", title: "Commands by language", about: "The command that starts the helper, for every language and system." },
      { slug: "helper-rules", title: "What the helper may do", about: "Reading, writing, your network, and how to stop or remove it." },
      { slug: "paste-structure", title: "Paste the structure", about: "See your tables and the diagram without connecting to anything." },
      { slug: "drop-backup", title: "Drop a backup", about: "Drag a backup file into the browser, and browse and query it there." },
    ],
  },
  {
    id: "features", title: "Features", color: "var(--series-2)",
    pages: [
      { slug: "overview", title: "Overview", about: "The size, shape and weak spots of a database on one page." },
      { slug: "explorer", title: "Database Explorer", about: "Page, sort, filter and search rows, follow keys and export what matches." },
      { slug: "relationships", title: "Relationships", about: "A diagram of the real keys, flat or in 3D." },
      { slug: "schema-designer", title: "Schema Designer", about: "Sketch tables beside the ones you have and get the SQL." },
      { slug: "sql-playground", title: "SQL Playground", about: "Write queries with completion that knows your tables." },
      { slug: "charts", title: "Data Visualization", about: "Turn a table or a query into a chart." },
      { slug: "query-history", title: "Saved queries and history", about: "Keep the queries you need and find the ones you ran." },
      { slug: "shortcuts", title: "Keyboard shortcuts", about: "Every key that does something, by page." },
    ],
  },
  {
    id: "running", title: "Safety and hosting", color: "var(--series-4)",
    pages: [
      { slug: "reading-and-writing", title: "Reading and writing", about: "Why nothing changes by accident, and how to allow changes." },
      { slug: "security", title: "Security", about: "What is encrypted, what is checked and what to know before you rely on it." },
      { slug: "self-hosting", title: "Run your own copy", about: "Install, build and start it on a server of your own." },
      { slug: "configuration", title: "Configuration", about: "Every setting, what it does and what it is when you leave it out." },
      { slug: "account", title: "Your account", about: "Theme, limits, password, signed-in devices and activity." },
      { slug: "limits", title: "Limits", about: "Every number in one place: rows, seconds, sizes and connections." },
      { slug: "troubleshooting", title: "Troubleshooting", about: "What each connection message means and what to do about it." },
    ],
  },
] as const;

export type Group = (typeof GROUPS)[number];
export type DocPage = Group["pages"][number];
export type Slug = DocPage["slug"];

export const PAGES: readonly DocPage[] = GROUPS.flatMap((g): readonly DocPage[] => g.pages);
export const pageAt = (slug: string) => PAGES.find((p) => p.slug === slug);
export const groupOf = (slug: Slug): Group => GROUPS.find((g) => g.pages.some((p) => p.slug === slug))!;
export const docHref = (slug: Slug, section?: string) => `/docs/${slug}${section ? `#${section}` : ""}`;

/** The page about connecting to each engine. A test checks that every working one is here. */
export const ENGINE_PAGE: Partial<Record<EngineId, Slug>> = { postgres: "postgresql", mysql: "mysql", mariadb: "mariadb", mongodb: "mongodb", sqlite: "sqlite" };

/** Where someone usually goes after a page. The map on the front page draws these as lines. */
export const LEADS_TO: Partial<Record<Slug, Slug[]>> = {
  "quick-start": ["connections", "explorer"],
  "how-it-works": ["local-databases", "security"],
  connections: ["databases", "reading-and-writing", "troubleshooting"],
  databases: ["connections"],
  postgresql: ["sql-playground", "reading-and-writing"],
  mysql: ["sql-playground", "reading-and-writing"],
  mariadb: ["mysql", "troubleshooting"],
  mongodb: ["sql-playground", "relationships"],
  sqlite: ["configuration", "schema-designer"],
  "local-databases": ["on-this-computer", "paste-structure", "drop-backup"],
  "on-this-computer": ["helper-commands", "troubleshooting"],
  "helper-commands": ["on-this-computer"],
  "helper-rules": ["reading-and-writing", "security"],
  "paste-structure": ["relationships", "schema-designer"],
  "drop-backup": ["sql-playground", "explorer"],
  overview: ["explorer", "relationships"],
  explorer: ["relationships", "shortcuts", "limits"],
  relationships: ["schema-designer"],
  "schema-designer": ["sql-playground", "reading-and-writing"],
  "sql-playground": ["charts", "query-history", "reading-and-writing"],
  charts: ["sql-playground"],
  "query-history": ["account"],
  shortcuts: ["sql-playground", "explorer"],
  "reading-and-writing": ["security"],
  security: ["configuration", "reading-and-writing"],
  "self-hosting": ["configuration", "security"],
  configuration: ["self-hosting", "sqlite"],
  account: ["query-history"],
  limits: ["explorer", "sql-playground"],
  troubleshooting: ["connections", "on-this-computer"],
};
