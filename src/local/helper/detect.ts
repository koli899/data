import net from "node:net";
import { BSON } from "mongodb";
import type { FoundDatabase } from "@/shared/local";

type Probe = { ports: number[]; /** What to send first. MySQL speaks before it's asked. */ hello?: Buffer; read: (reply: Buffer) => Omit<FoundDatabase, "port"> | null };

/** "Would you encrypt?" Every PostgreSQL answers with a single letter, before anyone signs in. */
const POSTGRES_HELLO = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);
const MONGO_HELLO = (() => {
  const body = Buffer.from(BSON.serialize({ hello: 1, $db: "admin" }));
  const head = Buffer.alloc(21);
  head.writeInt32LE(21 + body.length, 0);
  head.writeInt32LE(1, 4);
  head.writeInt32LE(2013, 12); // OP_MSG, with no flags and one document
  return Buffer.concat([head, body]);
})();

function readMysql(reply: Buffer): Omit<FoundDatabase, "port"> | null {
  // Three bytes of length, a counter, then protocol 10 and the version up to a zero byte.
  const end = reply.indexOf(0, 5);
  if (reply[4] !== 10 || end < 0) return null;
  const version = reply.toString("latin1", 5, end);
  // Old replication clients can't read two-digit versions, so MariaDB puts 5.5.5- in front.
  return /mariadb/i.test(version) ? { engine: "mariadb", version: version.replace(/^5\.5\.5-/, "").split("-")[0] } : { engine: "mysql", version: version.split("-")[0] };
}

const PROBES: Probe[] = [
  { ports: [5432, 5433, 5434, 55432], hello: POSTGRES_HELLO, read: (r) => (r.length === 1 && "SN".includes(r.toString("latin1")) ? { engine: "postgres", version: null } : null) },
  { ports: [3306, 3307, 3308, 53306, 53307], read: readMysql },
  { ports: [27017, 27018, 57017], hello: MONGO_HELLO, read: (r) => (r.length > 16 && r.readInt32LE(12) === 2013 ? { engine: "mongodb", version: null } : null) },
];

const PATIENCE_MS = 700;

export const knock = (port: number, { hello, read }: Pick<Probe, "hello" | "read">) => new Promise<FoundDatabase | null>((resolve) => {
  const socket = net.connect({ host: "127.0.0.1", port });
  const finish = (found: ReturnType<Probe["read"]>) => { clearTimeout(timer); socket.destroy(); resolve(found && { ...found, port }); };
  const timer = setTimeout(() => finish(null), PATIENCE_MS);
  socket.once("connect", () => { if (hello) socket.write(hello); });
  socket.once("data", (reply) => { try { finish(read(reply)); } catch { finish(null); } });
  socket.once("error", () => finish(null));
  socket.once("close", () => finish(null));
});

const REST_MS = 5_000;
let last: { at: number; found: Promise<FoundDatabase[]> } | null = null;

/**
 * Databases that answer on this computer's usual ports. Only asked for when someone looks at the
 * list: MySQL counts connections that never sign in, and shuts out an address that makes too many.
 */
export function findDatabases(): Promise<FoundDatabase[]> {
  if (last && Date.now() - last.at < REST_MS) return last.found;
  const found = Promise.all(PROBES.flatMap((probe) => probe.ports.map((port) => knock(port, probe)))).then((all) => all.filter((f) => f !== null));
  last = { at: Date.now(), found };
  return found;
}
