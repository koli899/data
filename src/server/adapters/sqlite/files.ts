import "server-only";
import { mkdir, open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { SQLITE_NAME, type SqliteFile, type SqliteFiles } from "@/shared/connection";
import { env } from "../../env";
import { ConnectionError } from "../../http/errors";

export type Folders = { sqliteDir: string; dataDir: string };
export type Located = SqliteFile & { /** The real path, with no links left in it. */ file: string };

const inside = (folder: string, file: string) => {
  const way = path.relative(folder, file);
  return way !== "" && way !== ".." && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way);
};

const outside = () => new ConnectionError("file_outside", "Only SQLite files in the server's own folder for them can be opened, and this one is somewhere else. Copy the file there, or set USEQUERY_SQLITE_DIR to the folder that holds it.");

async function rootOf({ sqliteDir, dataDir }: Folders): Promise<string> {
  // The default folder is ours to make. One that someone configured should be there already.
  if (inside(dataDir, sqliteDir)) await mkdir(/* turbopackIgnore: true */ sqliteDir, { recursive: true, mode: 0o700 }).catch(() => {});
  try {
    return await realpath(/* turbopackIgnore: true */ sqliteDir);
  } catch {
    throw new ConnectionError("file_missing", "The server's folder for SQLite files doesn't exist. Create it, or change USEQUERY_SQLITE_DIR.");
  }
}

/** The app's own database holds accounts and sealed passwords. It's never to be opened as a connection, whatever folder is configured. */
async function isOurs(file: string, root: string, { dataDir }: Folders): Promise<boolean> {
  const data = await realpath(/* turbopackIgnore: true */ dataDir).catch(() => dataDir);
  if (inside(data, file) && !inside(data, root)) return true;
  // A hard link is the same file under another name.
  const [here, own] = await Promise.all([file, path.join(data, "quarry.db")].map((f) => stat(/* turbopackIgnore: true */ f).catch(() => null)));
  return here !== null && own !== null && here.ino === own.ino && here.dev === own.dev;
}

const MAGIC = "SQLite format 3\0";
/** Reads the first bytes. A new database is an empty file until something is written to it. */
async function looksRight(file: string, size: number): Promise<boolean> {
  if (size === 0) return true;
  const handle = await open(/* turbopackIgnore: true */ file, "r");
  try {
    const { buffer } = await handle.read(Buffer.alloc(MAGIC.length), 0, MAGIC.length, 0);
    return buffer.toString("latin1") === MAGIC;
  } finally {
    await handle.close();
  }
}

/**
 * Turns the name on a connection into a file that may be opened. Links are followed first and the
 * result is what's checked, so neither ".." nor a link can lead out of the folder.
 */
export async function locate(name: string, folders: Folders = env): Promise<Located> {
  const root = await rootOf(folders);
  const wanted = name.trim();
  if (!wanted || wanted.includes("\0")) throw new ConnectionError("file_missing", "Choose a file.");
  // sqlite:///shop.db means the folder's shop.db to some tools and the disk's to others. Either has to end up in the folder.
  const within = path.join(/* turbopackIgnore: true */ root, wanted);
  const places = (path.isAbsolute(wanted) ? [wanted, within] : [within]).filter((p) => inside(root, p) || inside(folders.sqliteDir, p));
  // Said without looking, so the answer never tells whether a file exists elsewhere on the server.
  if (!places.length) throw outside();
  let file: string | null = null;
  for (const place of places) file ??= await realpath(/* turbopackIgnore: true */ place).catch(() => null);
  if (!file) throw new ConnectionError("file_missing", "There is no file with this name in the server's folder for SQLite files. Check the spelling, or choose one from the list.");
  if (!inside(root, file) || (await isOurs(file, root, folders))) throw outside();
  const found = await stat(/* turbopackIgnore: true */ file);
  if (!found.isFile()) throw new ConnectionError("file_unreadable", "This is a folder or a device, not a file.");
  const right = await looksRight(file, found.size).catch(() => {
    throw new ConnectionError("file_unreadable", "The server isn't allowed to read this file. Change its permissions so that the user the app runs as can.");
  });
  if (!right) throw new ConnectionError("file_unreadable", "This isn't a SQLite database. If it's encrypted, for example with SQLCipher, it can't be opened here.");
  return { file, name: path.relative(root, file).split(path.sep).join("/"), sizeBytes: found.size };
}

const LISTED = 200, VISITED = 4_000, DEPTH = 4;

/** The databases in the folder, nearest first. It stops early, because someone may point it at their whole home folder. */
export async function listFiles(folders: Folders = env): Promise<Omit<SqliteFiles, "folder">> {
  const root = await rootOf(folders);
  const files: SqliteFile[] = [];
  let level = [root], visited = 0;
  for (let depth = 0; depth < DEPTH && level.length; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      const entries = await readdir(/* turbopackIgnore: true */ folder, { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (files.length >= LISTED || visited++ >= VISITED) return { files, more: true };
        const at = path.join(folder, entry.name);
        if (entry.isDirectory()) { if (!entry.name.startsWith(".") && entry.name !== "node_modules") next.push(at); }
        else if (SQLITE_NAME.test(entry.name)) {
          // Offer only what would open.
          const found = await locate(path.relative(root, at), folders).catch(() => null);
          if (found) files.push({ name: found.name, sizeBytes: found.sizeBytes });
        }
      }
    }
    level = next;
  }
  return { files, more: false };
}
