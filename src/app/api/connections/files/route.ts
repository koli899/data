import { listFiles } from "@/server/adapters/sqlite/files";
import { env } from "@/server/env";
import { authed } from "@/server/http/handler";
import type { SqliteFiles } from "@/shared/connection";

/** SQLite files to choose from when adding a connection. */
export const GET = authed({ limit: "read" }, async (): Promise<SqliteFiles> => ({ ...(await listFiles()), folder: env.isProduction ? null : env.sqliteDir }));
