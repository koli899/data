import "server-only";
import type { EngineId } from "@/shared/metadata";
import type { AdapterFactory } from "./types";
import { createMariadbAdapter, createMysqlAdapter } from "./mysql";
import { createMongoAdapter } from "./mongodb";
import { createPostgresAdapter } from "./postgres";
import { createSqliteAdapter } from "./sqlite";

/** Engines the app can really talk to. Add a line here to ship another one. */
const factories: Partial<Record<EngineId, AdapterFactory>> = {
  postgres: createPostgresAdapter,
  mysql: createMysqlAdapter,
  mariadb: createMariadbAdapter,
  sqlite: createSqliteAdapter,
  mongodb: createMongoAdapter,
};

export const adapterFactory = (engine: EngineId): AdapterFactory | undefined => factories[engine];
