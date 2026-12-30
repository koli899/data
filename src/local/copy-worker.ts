import { PGlite } from "@electric-sql/pglite";
import { PostgresAdapter } from "@/server/adapters/postgres/adapter";
import { errorResponse } from "@/server/http/errors";
import type { CopyReply, CopyRequest } from "@/shared/local";
import { CopyExecutor, extensionsAt, extensionsIn, keepText, loadBackup, readBackup } from "./backup";
import { LocalDatabase } from "./database";

/**
 * Runs a dropped backup inside the browser, in a thread of its own. A query can't be interrupted
 * from in here, so the page ends the whole worker when one takes too long and starts another.
 */
const send = (reply: CopyReply) => postMessage(reply);
const never = new AbortController().signal;
let database: LocalDatabase | null = null;

const start = (extensions: string[], data?: Blob) =>
  PGlite.create({ loadDataDir: data, extensions: extensionsAt(extensions, (name) => new URL(`./extensions/${name}.tar.gz`, import.meta.url)) });
const serve = (db: PGlite) => { database = new LocalDatabase("postgres", false, async () => new PostgresAdapter(new CopyExecutor(keepText(db)))); };

async function answer(request: CopyRequest): Promise<unknown> {
  if (request.type === "load") {
    const text = await readBackup(request.file);
    const extensions = extensionsIn(text);
    const db = await start(extensions);
    const { skipped, more } = await loadBackup(db, text, (share) => send({ id: request.id, progress: share }));
    const data = await db.dumpDataDir("gzip");
    serve(db);
    return { data, extensions, skipped, more };
  }
  if (request.type === "open") return serve(await start(request.extensions, request.data));
  if (!database) throw new Error("not open");
  if (request.type === "call") return database.handle(request.method, request.action, request.input, never);
  const { pieces } = await database.export(request.input, never);
  for await (const piece of pieces) send({ id: request.id, piece });
}

addEventListener("message", ({ data: request }: MessageEvent<CopyRequest>) => {
  answer(request).then(
    (result) => send({ id: request.id, done: true, result }),
    async (error) => { const response = errorResponse(error); send({ id: request.id, done: true, failed: { status: response.status, body: await response.json() } }); },
  );
});
