import "server-only";
import type { ConnectionSecrets, DatabaseAdapter } from "../types";
import { PostgresAdapter } from "./adapter";
import { createPoolExecutor } from "./executor";

export { PostgresAdapter } from "./adapter";

export const createPostgresAdapter = async (secrets: ConnectionSecrets): Promise<DatabaseAdapter> =>
  new PostgresAdapter(await createPoolExecutor(secrets));
