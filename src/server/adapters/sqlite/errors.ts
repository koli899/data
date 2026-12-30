import "server-only";
import { lineAndColumn, stripComments } from "@/shared/sql";
import { AppError, ConnectionError } from "../../http/errors";
import type { ChildError } from "./processes";

const REFUSED: Record<string, () => AppError> = {
  write: () => new AppError("write_blocked", "Only statements that read are allowed in read-only mode."),
  no_effect: () => new AppError("query", "This has no effect here. Every statement runs on its own and is saved when it ends, so leave out BEGIN, COMMIT and settings, and run the rest."),
  vacuum_into: () => new AppError("write_blocked", "VACUUM INTO would write another file on the server, so it can't run here."),
};

/** What went wrong with the file itself, or null when it's about the statement. */
function fileProblem(code: string): AppError | null {
  if (/^SQLITE_(BUSY|LOCKED)/.test(code)) return new AppError("conflict", "Another program is writing to this file. Try again in a moment.");
  if (/^SQLITE_(NOTADB|CORRUPT)/.test(code)) return new ConnectionError("file_unreadable", "This file is damaged, or it isn't a SQLite database. If it's encrypted, for example with SQLCipher, it can't be opened here.");
  if (code === "SQLITE_READONLY_ROLLBACK") return new ConnectionError("file_unreadable", "A program stopped while it was writing to this file. Open the file once with that program, so it can put things right.");
  if (/^SQLITE_READONLY/.test(code)) return new AppError("write_blocked", "The server isn't allowed to change this file. Check the permissions of the file and its folder.");
  if (/^SQLITE_CANTOPEN/.test(code)) return new ConnectionError("file_unreadable", "SQLite couldn't open this file. If it uses write-ahead logging, the server also needs to be allowed to write to its folder.");
  if (/^SQLITE_(IOERR|FULL)/.test(code)) return new ConnectionError("file_unreadable", "The disk reported a problem or is full. Check the server.");
  return null;
}

const childError = (error: unknown): ChildError | null => (typeof error === "object" && error !== null && !(error instanceof Error) && "message" in error ? (error as ChildError) : null);

/** Maps a failure while connecting to a state and advice. */
export function toConnectionError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  return fileProblem(childError(error)?.code ?? "") ?? new ConnectionError("file_unreadable", "SQLite couldn't read this file.");
}

/** SQLite names what it stumbled over but not where. Point only when it's there once. A guess would send people to the wrong place. */
function locate(message: string, sql: string): number | null {
  if (message === "incomplete input") return sql.trimEnd().length;
  const name = (/^near "([\s\S]+)": syntax error$/.exec(message) ?? /^(?:no such (?:column|table|function|collation sequence|module|index|view|trigger)|ambiguous column name|wrong number of arguments to function): ?([^\s(]+)/.exec(message) ?? /^wrong number of arguments to function (\w+)/.exec(message))?.[1];
  if (!name) return null;
  for (const word of [name, name.split(".").at(-1)!]) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const found = [...sql.matchAll(new RegExp(`${/^\w/.test(word) ? "(?<![\\w$])" : ""}${escaped}${/\w$/.test(word) ? "(?![\\w$])" : ""}`, "gi"))];
    if (found.length === 1) return found[0].index;
  }
  return null;
}

function readable(message: string): string {
  const near = /^near "([\s\S]+)": syntax error$/.exec(message)?.[1];
  if (near) return `Syntax error near “${near.length > 40 ? `${near.slice(0, 40)}…` : near}”.`;
  if (message === "incomplete input") return "Syntax error: the statement ends too early.";
  if (/^Too few parameter values/.test(message)) return "This statement has a placeholder, such as ? or :name. Write the value in its place.";
  if (/^The supplied SQL string contains no statements/.test(message)) return "There is no statement to run.";
  const failed = /^(UNIQUE|NOT NULL|CHECK|FOREIGN KEY) constraint failed(?:: ([\s\S]+))?$/.exec(message);
  if (failed) return {
    UNIQUE: `Another row already has this value in ${failed[2]}.`, "NOT NULL": `${failed[2]} can't be empty.`,
    CHECK: `The rule ${failed[2]} isn't met.`, "FOREIGN KEY": "A foreign key would point to a row that doesn't exist.",
  }[failed[1]]!;
  return message.replace(/^./, (c) => c.toUpperCase());
}

/** Maps a failed statement. Positions refer to `sql`. */
export function toQueryError(error: unknown, sql = ""): AppError {
  if (error instanceof AppError) return error;
  const e = childError(error);
  // SQLite didn't say this, so it's a fault of ours. Don't blame the statement for it.
  if (!e) throw error;
  if (e.code === "STATEMENT_REFUSED") return REFUSED[e.message]();
  const file = fileProblem(e.code ?? "");
  if (file) return file;
  const position = sql ? locate(e.message, sql) : null;
  const at = position === null ? null : lineAndColumn(sql, position);
  const hint = /^no such column: "/.test(e.message) || (/^no such column/.test(e.message) && /"/.test(stripComments(sql, "sqlite"))) ? "Text goes in single quotes. Double quotes are for names of tables and columns." : null;
  return new AppError("query", readable(e.message), { sql: { position, line: at?.line ?? null, column: at?.column ?? null, detail: null, hint, sqlState: null } });
}
