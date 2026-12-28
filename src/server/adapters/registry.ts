import "server-only";
import type { EngineId } from "@/shared/metadata";
import type { AdapterFactory } from "./types";
import { createPostgresAdapter } from "./postgres";

/** Engines Quarry can really talk to. Add a line here to ship another one. */
const factories: Partial<Record<EngineId, AdapterFactory>> = {
  postgres: createPostgresAdapter,
};

export const adapterFactory = (engine: EngineId): AdapterFactory | undefined => factories[engine];
