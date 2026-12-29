import type { EngineId } from "./metadata";

export type EngineInfo = {
  id: EngineId;
  label: string;
  defaultPort: number | null;
  schemes: string[];
  /** Only engines with a working adapter are true. The UI never offers the others. */
  available: boolean;
  example: string;
};

export const ENGINES: EngineInfo[] = [
  { id: "postgres", label: "PostgreSQL", defaultPort: 5432, schemes: ["postgresql", "postgres"], available: true, example: "postgresql://user:password@host:5432/database" },
  { id: "mysql", label: "MySQL", defaultPort: 3306, schemes: ["mysql", "mysql2"], available: true, example: "mysql://user:password@host:3306/database" },
  { id: "mariadb", label: "MariaDB", defaultPort: 3306, schemes: ["mariadb"], available: true, example: "mariadb://user:password@host:3306/database" },
  { id: "sqlite", label: "SQLite", defaultPort: null, schemes: ["sqlite", "sqlite3", "file"], available: true, example: "sqlite:shop.db" },
  { id: "mssql", label: "SQL Server", defaultPort: 1433, schemes: ["sqlserver", "mssql"], available: false, example: "sqlserver://user:password@host:1433/database" },
  { id: "mongodb", label: "MongoDB", defaultPort: 27017, schemes: ["mongodb", "mongodb+srv"], available: false, example: "mongodb://user:password@host:27017/database" },
];

export const engineInfo = (id: EngineId) => ENGINES.find((e) => e.id === id)!;

/** "PostgreSQL, MySQL, MariaDB and SQLite" */
export const WORKING_ENGINES = new Intl.ListFormat("en-GB").format(ENGINES.filter((e) => e.available).map((e) => e.label));
