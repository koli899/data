import { skipPostgres } from "@/shared/sql";

/** One step of a plain SQL backup. `end` is where it stops in the file, to show how far along things are. */
export type Step = { sql: string; end: number; /** The rows below a COPY ... FROM stdin. */ rows?: string };

/** The next place where a quote, a comment or the end of a statement can be. Backups are mostly text in between. */
const NEXT = /['"$;]|--|\/\*/g;
const COPY_IN = /^\s*copy\b[\s\S]*\bfrom\s+stdin\b/i;
/** A function whose body is SQL rather than quoted text has semicolons of its own. */
const openBody = (sql: string) => /\bbegin\s+atomic\b/i.test(sql) && !/\bend\s*$/i.test(sql);

/** Reads what pg_dump writes: SQL, rows between COPY and \., and instructions for psql, which start with a backslash. */
export function* readDump(text: string): Generator<Step> {
  let at = 0;
  while (at < text.length) {
    // Between statements: blank space, comments, and instructions for psql.
    const blank = /\s*/y;
    blank.lastIndex = at;
    at += blank.exec(text)![0].length;
    if (at >= text.length) return;
    if (text[at] === "\\" || text.startsWith("--", at)) {
      const line = text.indexOf("\n", at);
      const command = text.slice(at, line < 0 ? undefined : line).trim();
      if (command[0] === "\\") yield { sql: command, end: at };
      at = line < 0 ? text.length : line + 1;
      continue;
    }

    const start = at;
    let end = text.length;
    NEXT.lastIndex = at;
    for (let m = NEXT.exec(text); m; m = NEXT.exec(text)) {
      if (m[0] === ";") {
        if (openBody(text.slice(start, m.index))) continue;
        end = m.index;
        break;
      }
      NEXT.lastIndex = Math.max(skipPostgres(text, m.index) ?? 0, m.index + 1);
    }
    const sql = text.slice(start, end);
    at = end + 1;
    if (!COPY_IN.test(sql)) {
      if (sql.trim()) yield { sql, end: Math.min(at, text.length) };
      continue;
    }
    const line = text.indexOf("\n", at);
    const from = line < 0 ? text.length : line + 1;
    // The rows end at a line with \. on it, and there may be none. A backslash in a row is always written as two.
    let to = text.startsWith("\\.", from) ? from : text.indexOf("\n\\.", from);
    if (to < 0) to = text.length;
    const rows = to > from ? text.slice(from, Math.min(to + 1, text.length)) : "";
    const after = text.indexOf("\n", to === from ? from : to + 1);
    at = after < 0 ? text.length : after + 1;
    yield { sql, rows, end: at };
  }
}

/** Who may do what, and other things that mean nothing for a copy with a single user. */
const POINTLESS = /^(alter\s[\s\S]*\sowner\s+to\s|grant\s|revoke\s|alter\s+default\s+privileges\b|set\s+(session\s+authorization|role)\b|(create|alter|drop)\s+(role|user|group|database|tablespace|publication|subscription)\b|security\s+label\b|comment\s+on\s+(extension|database|role)\b|begin\s*$|begin\s+(work|transaction)|start\s+transaction|commit\b|end\s*$)/i;
export const isPointless = (sql: string) => POINTLESS.test(sql.trim());

/** What kind of file this is, when it isn't a plain SQL backup of PostgreSQL. Null means go ahead. */
export function refusal(head: Uint8Array): string | null {
  const start = new TextDecoder("latin1").decode(head.slice(0, 4096));
  if (start.startsWith("PGDMP")) return "This backup is in PostgreSQL's own compressed format. Turn it into SQL first: pg_restore -f backup.sql your-file";
  if (start.startsWith("SQLite format 3")) return "This is a SQLite database, not a PostgreSQL backup.";
  if (start.startsWith("PK\x03\x04")) return "This is a ZIP file. Unpack it and choose the .sql file inside.";
  if (/^\s*(--|\/\*)[^\n]*(mysql|mariadb) dump/im.test(start) || /ENGINE\s*=\s*(InnoDB|MyISAM)/i.test(start)) return "This is a MySQL or MariaDB backup. Only PostgreSQL backups can be opened here. To see a live MySQL database, choose “On this computer”.";
  if (/PostgreSQL database cluster dump/i.test(start)) return "This backup holds every database on a server. Make one of a single database instead: pg_dump your-database > backup.sql";
  // Text has no zero bytes, unless every other one is: then it's UTF-16, which is read as such.
  if (!isUtf16(head) && head.slice(0, 4096).includes(0)) return "This isn't a text file. Choose a backup in plain SQL: pg_dump your-database > backup.sql";
  return null;
}

/** What > writes in older versions of PowerShell. */
export const isUtf16 = (head: Uint8Array) => head[0] === 0xff && head[1] === 0xfe;
export const isGzip = (head: Uint8Array) => head[0] === 0x1f && head[1] === 0x8b;
