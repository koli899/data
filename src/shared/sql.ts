import type { EngineId } from "./metadata";
import { classifyShell, splitShell } from "./mongo/classify";

/** The language a database speaks. MariaDB shares MySQL's SQL, and MongoDB has no SQL: its statements are those of its shell. */
export type Dialect = "postgres" | "mysql" | "sqlite" | "mongo";
export const dialectOf = (engine: EngineId): Dialect => (engine === "mysql" || engine === "mariadb" ? "mysql" : engine === "sqlite" ? "sqlite" : engine === "mongodb" ? "mongo" : "postgres");

/**
 * A small SQL scanner. It only needs to know where statements, strings and
 * comments begin and end, which is enough to split scripts and classify intent.
 * It is a first gate: the READ ONLY transaction on the server is the real one.
 */
export type Statement = { text: string; start: number; end: number };

/** Returns where a comment or quoted text that starts at `i` ends, or null when none starts there. */
function skipQuoted(sql: string, i: number, dialect: Dialect): number | null {
  return dialect === "mysql" ? skipMysql(sql, i) : dialect === "sqlite" ? skipSqlite(sql, i) : skipPostgres(sql, i);
}

const lineEnd = (sql: string, i: number) => {
  const end = sql.indexOf("\n", i);
  return end < 0 ? sql.length : end;
};

/** MySQL runs the text inside these comments, so the scanner must read it as code. */
const RUNS = /\/\*M?!\d*/y;
const runsAt = (sql: string, i: number) => {
  RUNS.lastIndex = i;
  return RUNS.exec(sql)?.[0].length ?? 0;
};

function skipMysql(sql: string, i: number): number | null {
  const ch = sql[i], next = sql[i + 1];
  // Two dashes only start a comment when a space or control character follows: 5--3 is arithmetic. Exactly as the
  // server sees it, so not \s: that also matches the no-break space, and would hide code that the server runs.
  if (ch === "#" || (ch === "-" && next === "-" && (i + 2 >= sql.length || sql[i + 2] <= " " || sql[i + 2] === "\x7f"))) return lineEnd(sql, i);
  if (ch === "/" && next === "*" && !runsAt(sql, i)) {
    const end = sql.indexOf("*/", i + 2);
    return end < 0 ? sql.length : end + 2;
  }
  if (ch === "'" || ch === '"' || ch === "`") {
    for (let j = i + 1; j < sql.length; j++) {
      if (sql[j] === "\\" && ch !== "`") j++;
      else if (sql[j] === ch) {
        if (sql[j + 1] !== ch) return j + 1;
        j++;
      }
    }
    return sql.length;
  }
  return null;
}

function skipSqlite(sql: string, i: number): number | null {
  const ch = sql[i], next = sql[i + 1];
  if (ch === "-" && next === "-") return lineEnd(sql, i);
  if (ch === "/" && next === "*") {
    const end = sql.indexOf("*/", i + 2);
    return end < 0 ? sql.length : end + 2;
  }
  if (ch === "[") {
    const end = sql.indexOf("]", i);
    return end < 0 ? sql.length : end + 1;
  }
  if (ch === "'" || ch === '"' || ch === "`") {
    // Two quotes in a row stand for one. A backslash is an ordinary character.
    let end = sql.indexOf(ch, i + 1);
    while (end >= 0 && sql[end + 1] === ch) end = sql.indexOf(ch, end + 2);
    return end < 0 ? sql.length : end + 1;
  }
  return null;
}

export function skipPostgres(sql: string, i: number): number | null {
  const ch = sql[i];
  const next = sql[i + 1];
  if (ch === "-" && next === "-") {
    // Here a carriage return ends the comment too.
    const end = sql.indexOf("\r", i), line = lineEnd(sql, i);
    return end < 0 ? line : Math.min(end, line);
  }
  if (ch === "/" && next === "*") {
    let depth = 1; // Postgres block comments nest.
    let j = i + 2;
    while (j < sql.length && depth > 0) {
      if (sql[j] === "/" && sql[j + 1] === "*") { depth++; j += 2; }
      else if (sql[j] === "*" && sql[j + 1] === "/") { depth--; j += 2; }
      else j++;
    }
    return j;
  }
  if (ch === "'" || ch === '"') {
    const escapes = ch === "'" && /e/i.test(sql[i - 1] ?? "") && !/[\w$]/.test(sql[i - 2] ?? "");
    let j = i + 1;
    while (j < sql.length) {
      if (escapes && sql[j] === "\\") { j += 2; continue; }
      if (sql[j] === ch) {
        if (sql[j + 1] === ch) { j += 2; continue; }
        return j + 1;
      }
      j++;
    }
    return sql.length;
  }
  if (ch === "$" && !/[\w$]/.test(sql[i - 1] ?? "")) {
    const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i, i + 66))?.[0];
    if (tag) {
      const end = sql.indexOf(tag, i + tag.length);
      return end < 0 ? sql.length : end + tag.length;
    }
  }
  return null;
}

const isComment = (sql: string, i: number) => sql[i] === "#" || (sql[i] === "-" && sql[i + 1] === "-") || (sql[i] === "/" && sql[i + 1] === "*");
/** A SQLite trigger holds statements of its own, and goes on until an END that follows one of them. */
const insideTrigger = (sql: string) => {
  const body = skeleton(sql, "sqlite");
  return /^\s*create\s+(temp\s+|temporary\s+)?trigger\b/i.test(body) && !/;\s*end\s*$/i.test(body);
};
const ROUTINE = /^\s*create\b[\s\S]*\b(procedure|function|trigger|event)\b/i;
const DELIMITER = /[ \t]*delimiter[ \t]+(\S+)[^\n]*(?:\n|$)/iy;
const WORD = /[a-z_][\w$]*/iy;

export function splitStatements(sql: string, dialect: Dialect = "postgres"): Statement[] {
  if (dialect === "mongo") return splitShell(sql);
  const out: Statement[] = [];
  let start = 0;
  let delimiter = ";";
  // Inside BEGIN ... END of a MySQL routine a semicolon ends an inner statement, not this one.
  let depth = 0;
  const push = (end: number) => {
    const raw = sql.slice(start, end);
    if (stripComments(raw, dialect).trim()) {
      const lead = raw.length - raw.trimStart().length;
      out.push({ text: raw.trim(), start: start + lead, end: start + lead + raw.trim().length });
    }
    start = end + delimiter.length;
    depth = 0;
  };
  let i = 0;
  while (i < sql.length) {
    if (dialect === "mysql" && (i === 0 || sql[i - 1] === "\n")) {
      // Not SQL: an instruction of the mysql client that scripts are full of.
      DELIMITER.lastIndex = i;
      const change = DELIMITER.exec(sql);
      if (change && !stripComments(sql.slice(start, i), dialect).trim()) {
        delimiter = change[1];
        start = i += change[0].length;
        continue;
      }
    }
    const skipped = skipQuoted(sql, i, dialect);
    if (skipped !== null) { i = skipped; continue; }
    if (sql.startsWith(delimiter, i) && (depth === 0 || delimiter !== ";") && !(dialect === "sqlite" && insideTrigger(sql.slice(start, i)))) { push(i); i = start; continue; }
    if (dialect === "mysql" && /[a-z]/i.test(sql[i]) && !/[\w$@.]/.test(sql[i - 1] ?? "")) {
      WORD.lastIndex = i;
      // A name may hold a $, but in END$$ the delimiter wins.
      const word = WORD.exec(sql)![0].split(delimiter)[0].toLowerCase();
      // BEGIN alone starts a transaction. MariaDB's BEGIN NOT ATOMIC starts a block outside a routine.
      if (word === "begin" || word === "case") { if (depth > 0 || ROUTINE.test(skeleton(sql.slice(start, i), dialect)) || /^begin\s+not\s+atomic\b/i.test(sql.slice(i, i + 40))) depth++; }
      else if (word === "end" && depth > 0) {
        // END CASE closes a block. END IF and the loops close one that was never counted.
        const closes = /^\s+(case|if|loop|while|repeat)\b/i.exec(sql.slice(i + 3, i + 40));
        if (!closes || closes[1].toLowerCase() === "case") depth--;
        if (closes) i += closes[0].length;
      }
      i += word.length;
      continue;
    }
    i++;
  }
  push(sql.length);
  return out;
}

/** Replaces comments with a space and leaves strings untouched. */
export function stripComments(sql: string, dialect: Dialect = "postgres"): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i, dialect);
    if (skipped === null) { out += sql[i++]; continue; }
    out += isComment(sql, i) ? " " : sql.slice(i, skipped);
    i = skipped;
  }
  return out;
}

/** Same text with comments and the contents of quotes blanked, for keyword checks. */
function skeleton(sql: string, dialect: Dialect): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i, dialect);
    if (skipped === null) { out += sql[i++]; continue; }
    out += " ";
    i = skipped;
  }
  return out;
}

const READ_VERBS = new Set(["select", "with", "values", "table", "show", "explain"]);
const WRITE_WORDS = /\b(insert\s+into|update|delete\s+from|merge\s+into|into)\b/i;

export type StatementKind = {
  verb: string;
  /** Allowed in read mode. */
  readOnly: boolean;
  /** Can be wrapped in a cursor so only the requested rows are read. */
  cursorable: boolean;
  /** Drops or rewrites data without a WHERE clause. Shown in the confirmation. */
  destructive: boolean;
};

const destroys = (body: string) =>
  /^(drop|truncate)\b/i.test(body) ||
  (/^alter\b/i.test(body) && /\bdrop\b/i.test(body)) ||
  (/^(update|delete)\b/i.test(body) && !/\bwhere\b/i.test(body));

/** Extra words MySQL reads with. DESCRIBE is its name for EXPLAIN. */
const MYSQL_READ_VERBS = new Set([...READ_VERBS, "describe", "desc"]);

function classifyMysql(sql: string): StatementKind {
  const raw = skeleton(sql, "mysql");
  // Code inside /*! ... */ depends on the server's version, so what it does can't be known here.
  const hidden = /\/\*M?!/.test(raw);
  const body = raw.replace(/\/\*M?!\d*|\*\//g, " ").trim().replace(/^\(+\s*/, "");
  const verb = (/^[a-z]+/i.exec(body)?.[0] ?? "").toLowerCase();
  // MariaDB writes EXPLAIN ANALYZE as ANALYZE SELECT. ANALYZE TABLE is something else, and ends the transaction it's in.
  const analyzes = /^analyze\s+(format\s*=\s*\w+\s+)?[(\s]*(select|with)\b/i.test(body);
  let readOnly = (MYSQL_READ_VERBS.has(verb) || analyzes) && !hidden;
  // INTO writes a file on the server or a variable. These are reserved words, so a bare match is never a column.
  if (verb !== "show" && /\binto\b/i.test(body)) readOnly = false;
  if (/\bfor\s+(update|share)\b|\block\s+in\s+share\s+mode\b/i.test(body)) readOnly = false;
  if (verb === "with" && /\b(update|delete)\b/i.test(body)) readOnly = false;
  if (/^(explain|describe|desc|analyze)$/.test(verb) && /\banalyze\b/i.test(body) && /\b(insert|update|delete|replace\s+into)\b/i.test(body)) readOnly = false;
  return { verb, readOnly, cursorable: readOnly && ["select", "with", "values", "table"].includes(verb), destructive: destroys(body) };
}

/** PRAGMAs that only report something. Those in the second group name a table or an index first. */
const SQLITE_REPORTS = new Set("application_id auto_vacuum cache_size collation_list compile_options data_version encoding foreign_keys freelist_count function_list module_list page_count page_size pragma_list schema_version user_version".split(" "));
const SQLITE_LOOKUPS = new Set("foreign_key_check foreign_key_list index_info index_list index_xinfo integrity_check quick_check table_info table_list table_xinfo".split(" "));

function classifySqlite(sql: string): StatementKind {
  const body = skeleton(sql, "sqlite").trim();
  // EXPLAIN runs nothing, except that a PRAGMA inside it can still take effect.
  const inner = body.replace(/^explain\b(\s+query\s+plan\b)?\s*/i, "");
  const verb = (/^[a-z]+/i.exec(body)?.[0] ?? "").toLowerCase();
  const pragma = /^pragma\s+(?:\w+\s*\.\s*)?(\w+)\s*([(=])?/i.exec(inner);
  let readOnly: boolean;
  if (/^pragma\b/i.test(inner)) readOnly = pragma !== null && (SQLITE_LOOKUPS.has(pragma[1].toLowerCase()) ? pragma[2] !== "=" : SQLITE_REPORTS.has(pragma[1].toLowerCase()) && !pragma[2]);
  else if (verb === "explain") readOnly = true;
  // These words are reserved, so outside quotes they are never the name of a column.
  else readOnly = verb === "select" || verb === "values" || (verb === "with" && !/\b(insert|update|delete)\b|\breplace\s+into\b/i.test(body));
  return { verb, readOnly, cursorable: readOnly && verb !== "explain" && verb !== "pragma", destructive: destroys(body) };
}

export function classify(sql: string, dialect: Dialect = "postgres"): StatementKind {
  if (dialect === "mysql") return classifyMysql(sql);
  if (dialect === "sqlite") return classifySqlite(sql);
  if (dialect === "mongo") return classifyShell(sql);
  const body = skeleton(sql, dialect).trim().replace(/^\(+\s*/, "");
  const verb = (/^[a-z]+/i.exec(body)?.[0] ?? "").toLowerCase();
  let readOnly = READ_VERBS.has(verb);
  if (verb === "with" && /\b(insert\s+into|update\s+\S+[\s\S]*\bset|delete\s+from|merge\s+into)\b/i.test(body)) readOnly = false;
  if (verb === "select" && /\bselect\b[\s\S]*?\binto\s+(?!strict\b)[\w"]/i.test(body.split(/\bfrom\b/i)[0])) readOnly = false;
  // EXPLAIN ANALYZE runs the statement it explains.
  if (verb === "explain" && /\banalyze\b/i.test(body) && WRITE_WORDS.test(body)) readOnly = false;
  return { verb, readOnly, cursorable: readOnly && verb !== "show" && verb !== "explain", destructive: destroys(body) };
}

/** Whether the tables, columns or indexes may be different after this. In MongoDB the first document makes the collection. */
export const changesSchema = (verb: string, dialect: Dialect) =>
  dialect === "mongo" ? /^(create|drop|rename|collMod|hide|unhide|insert|bulk|aggregate \$)/.test(verb) : /^(create|alter|drop|comment|truncate|rename)$/.test(verb);

export function lineAndColumn(text: string, position: number) {
  const before = text.slice(0, Math.max(0, position));
  const line = before.split("\n").length;
  return { line, column: before.length - before.lastIndexOf("\n") };
}

const RESERVED = new Set(
  "all analyse analyze and any array as asc asymmetric both case cast check collate column constraint create current_date current_role current_time current_timestamp current_user default deferrable desc distinct do else end except false fetch for foreign from grant group having in initially intersect into lateral leading limit localtime localtimestamp not null offset on only or order placing primary references returning select session_user some symmetric table then to trailing true union unique user using variadic when where window with".split(" "),
);

/** Every word MySQL 8 and 9 reserve, from information_schema.keywords, and then those that MariaDB 10.5 to 12 can't read as a bare name. */
const MYSQL_RESERVED = new Set(
  ("accessible add all alter analyze and as asc asensitive before between bigint binary blob both by call cascade case change char character check collate column condition constraint continue convert create cross cube cume_dist current_date current_time current_timestamp current_user cursor database databases day_hour day_microsecond day_minute day_second dec decimal declare default delayed delete dense_rank desc describe deterministic distinct distinctrow div double drop dual each else elseif empty enclosed escaped except exists exit explain false fetch first_value float float4 float8 for force foreign from fulltext function generated get grant group grouping groups having high_priority hour_microsecond hour_minute hour_second if ignore in index infile inner inout insensitive insert int int1 int2 int3 int4 int8 integer intersect interval into io_after_gtids io_before_gtids is iterate join json_table key keys kill lag last_value lateral lead leading leave left library like limit linear lines load localtime localtimestamp lock long longblob longtext loop low_priority manual match maxvalue mediumblob mediumint mediumtext middleint minute_microsecond minute_second mod modifies natural no_write_to_binlog not nth_value ntile null numeric of on optimize optimizer_costs option optionally or order out outer outfile over parallel partition percent_rank precision primary procedure purge qualify range rank read read_write reads real recursive references regexp release rename repeat replace require resignal restrict return revoke right rlike row row_number rows schema schemas second_microsecond select sensitive separator sets set show signal smallint spatial specific sql sql_big_result sql_calc_found_rows sql_small_result sqlexception sqlstate sqlwarning ssl starting stored straight_join system table tablesample terminated then tinyblob tinyint tinytext to trailing trigger true undo union unique unlock unsigned update usage use using utc_date utc_time utc_timestamp values varbinary varchar varcharacter varying virtual when where while window with write xor year_month zerofill" +
    " conversion current_path current_role delete_domain_id do_domain_ids ignore_domain_ids master_demote_to_replica master_demote_to_slave master_ssl_verify_server_cert offset page_checksum parse_vcol_expr portion ref_system_id returning sql_after_gtids sql_before_gtids sql_buffer_result sql_cache sql_no_cache stats_auto_recalc stats_persistent stats_sample_pages vector").split(" "),
);

/** Keywords that SQLite can't read as a bare name, found by trying each as a table, a column and an alias. Then three that already mean something. */
const SQLITE_RESERVED = new Set(
  "add all alter and as autoincrement between case cast check collate commit constraint create cross current_date current_time current_timestamp default deferrable delete distinct drop else end escape except exists foreign from full group having if in index inner insert intersect into is isnull join left limit natural not nothing notnull null on or order outer primary raise references returning right select set table then to transaction union unique update using values when where window with true false rowid".split(" "),
);

/** Quotes only when needed so generated SQL stays readable. Always safe. */
export function quoteIdent(name: string, dialect: Dialect = "postgres"): string {
  // In a path or a statement of the shell, a name is only itself.
  if (dialect === "mongo") return name;
  // MySQL keeps the case of a bare name, so capitals need no quotes there.
  if (dialect === "mysql") return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !MYSQL_RESERVED.has(name.toLowerCase()) ? name : `\`${name.replaceAll("`", "``")}\``;
  if (dialect === "sqlite" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !SQLITE_RESERVED.has(name.toLowerCase())) return name;
  return dialect === "postgres" && /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name) ? name : `"${name.replaceAll('"', '""')}"`;
}

/** The one schema of a SQLite file. */
export const SQLITE_SCHEMA = "main";

/** SQLite's only schema goes without saying, and some statements refuse to read it. */
export const qualified = (schema: string, name: string, dialect: Dialect = "postgres") =>
  (dialect === "sqlite" && schema === SQLITE_SCHEMA) || dialect === "mongo" ? quoteIdent(name, dialect) : `${quoteIdent(schema, dialect)}.${quoteIdent(name, dialect)}`;

/** A string literal. MySQL reads a backslash as an escape. */
export const quoteText = (value: string, dialect: Dialect = "postgres") =>
  `'${(dialect === "mysql" ? value.replaceAll("\\", "\\\\") : value).replaceAll("'", "''")}'`;

/** Hides passwords before SQL is stored in history or in the browser. */
export const redactSecrets = (sql: string) =>
  sql
    .replace(/(\bpassword\s+)(?:e)?'(?:[^']|'')*'/gi, "$1'***'")
    .replace(/(\bpassword\s*=\s*)[^\s'"&;,)]+/gi, "$1***")
    // MongoDB: { password: "..." }
    .replace(/((?:["']?)\b(?:password|passwd|pwd|passphrase)["']?\s*:\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/gi, '$1"***"')
    // MariaDB: IDENTIFIED VIA ed25519 USING PASSWORD('...'), SET PASSWORD = PASSWORD('...')
    .replace(/(\bpassword\s*\(\s*|\bidentified\s+via\s[^;']*?\busing\s+)(?:'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*")/gi, "$1'***'")
    // MySQL: CREATE USER ... IDENTIFIED BY '...', SET PASSWORD = '...', SOURCE_PASSWORD = '...'
    .replace(/(\bidentified\s+(?:with\s+\S+\s+)?(?:by|as)\s+|\bset\s+password\b[^;=]*=\s*|\breplace\s+|\w_password\s*=\s*)(?:'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*")/gi, "$1'***'")
    .replace(/(\b[a-z][\w+.-]*:\/\/[^\s:/@']+:)[^\s@']+@/gi, "$1***@");
