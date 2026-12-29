/**
 * Reads the statements people write in MongoDB's own shell, such as
 * db.orders.find({ status: "paid" }).limit(5). It is a parser, not an evaluator:
 * nothing in the text is ever run as JavaScript. What it can't read, it refuses.
 */
type At = { start: number; end: number };
export type Node = At & (
  | { kind: "object"; entries: { key: string; value: Node; start: number }[] }
  | { kind: "array"; items: Node[] }
  | { kind: "string"; value: string }
  /** As written, so NumberLong(...) and large whole numbers keep every digit. */
  | { kind: "number"; raw: string }
  | { kind: "literal"; value: boolean | null }
  | { kind: "regex"; pattern: string; flags: string }
  /** ObjectId("..."), ISODate("...") and the other types JSON has no words for. */
  | { kind: "make"; type: string; args: Node[] }
);
export type Call = At & { name: string; args: Node[] };
/** db.fs.files.find({}).limit(5) is the collection fs.files with the calls find and limit. */
export type Command = At & { collection: string | null; calls: Call[] };

export class ShellSyntaxError extends Error {
  constructor(message: string, readonly position: number, readonly hint: string | null = null) {
    super(message);
  }
}

/** What a query may build. The names on the left are how the shell writes them, and those on the right are what they mean. */
export const MAKERS: Record<string, string> = {
  ObjectId: "objectId", ISODate: "date", Date: "date", NumberInt: "int", Int32: "int", NumberLong: "long", Long: "long", NumberDecimal: "decimal", Decimal128: "decimal",
  Double: "double", UUID: "uuid", BinData: "binData", HexData: "hexData", Timestamp: "timestamp", MinKey: "minKey", MaxKey: "maxKey", RegExp: "regex",
};

const NAME = /[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*/y;
const NUMBER = /0x[\da-f]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?\d+)?/iy;
const match = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
};

/** Where a comment that starts at `i` ends, or null when none does. */
export function skipComment(text: string, i: number): number | null {
  if (text[i] !== "/") return null;
  const close = text[i + 1] === "/" ? "\n" : text[i + 1] === "*" ? "*/" : null;
  if (!close) return null;
  const end = text.indexOf(close, i + 2);
  return end < 0 ? text.length : close === "\n" ? end : end + 2;
}

/** Where quoted text that starts at `i` ends. Unclosed text ends with the line, except between backticks. */
export function skipString(text: string, i: number): number | null {
  const quote = text[i];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === "\\") j++;
    else if (text[j] === quote) return j + 1;
    else if (text[j] === "\n" && quote !== "`") return j;
  }
  return text.length;
}

/** Where a pattern like /abc/i ends. Only call this where a value may start: elsewhere a slash divides. */
export function skipRegex(text: string, i: number): number | null {
  if (text[i] !== "/" || text[i + 1] === "/" || text[i + 1] === "*") return null;
  let set = false;
  for (let j = i + 1; j < text.length && text[j] !== "\n"; j++) {
    if (text[j] === "\\") j++;
    else if (text[j] === "[") set = true;
    else if (text[j] === "]") set = false;
    else if (text[j] === "/" && !set) return j + 1 + /^[a-z]*/i.exec(text.slice(j + 1, j + 12))![0].length;
  }
  return null;
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };
const ONE_AT_A_TIME = "Write statements like db.orders.find({ status: \"paid\" }). Variables, functions and loops don't work here.";

class Parser {
  i = 0;
  private depth = 0;

  constructor(private readonly text: string) {}

  fail(message: string, at = this.i, hint: string | null = null): never {
    throw new ShellSyntaxError(message, Math.min(at, this.text.length), hint);
  }

  space() {
    for (;;) {
      while (/\s/.test(this.text[this.i] ?? "")) this.i++;
      const end = skipComment(this.text, this.i);
      if (end === null) return;
      this.i = end;
    }
  }

  peek() {
    this.space();
    return this.text[this.i] ?? "";
  }

  take(symbol: string) {
    if (this.peek() !== symbol) return false;
    this.i++;
    return true;
  }

  expect(symbol: string, after: string) {
    if (this.take(symbol)) return;
    const found = this.found();
    this.fail(found ? `Expected “${symbol}” ${after}, but found “${found}”.` : `Expected “${symbol}” ${after}, but the statement ends here.`);
  }

  /** The next word or symbol, for messages. */
  found() {
    this.space();
    return match(NAME, this.text, this.i) ?? match(NUMBER, this.text, this.i) ?? this.text[this.i] ?? "";
  }

  name() {
    this.space();
    const word = match(NAME, this.text, this.i);
    if (word) this.i += word.length;
    return word;
  }

  string(): string {
    const start = this.i, end = skipString(this.text, start)!, quote = this.text[start];
    if (this.text[end - 1] !== quote || end - start < 2) this.fail("This text has no closing quote.", start);
    const raw = this.text.slice(start + 1, end - 1);
    if (quote === "`" && raw.includes("${")) this.fail("Text with ${...} inside isn't supported.", start + raw.indexOf("${") + 1, "Write the value itself.");
    this.i = end;
    return raw.replace(/\\(?:u\{([\da-f]{1,6})\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[\s\S]))/gi, (_, point?: string, unicode?: string, byte?: string, one?: string) => {
      const code = point ?? unicode ?? byte;
      if (code !== undefined) return parseInt(code, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(code, 16)) : "\ufffd";
      return /[\r\n]/.test(one!) ? "" : (ESCAPES[one!] ?? one!);
    });
  }

  list(close: string): Node[] {
    const items: Node[] = [];
    while (!this.take(close)) {
      items.push(this.value());
      if (!this.take(",") && this.peek() !== close) this.expect(close, close === ")" ? "or a comma" : "or a comma in this list");
    }
    return items;
  }

  /** Plain sums are common in queries: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000). */
  value(): Node {
    return this.sum(0);
  }

  private sum(level: 0 | 1): Node {
    const signs = level === 0 ? "+-" : "*/";
    let left = level === 0 ? this.sum(1) : this.atom();
    for (;;) {
      const sign = this.peek();
      if (!sign || !signs.includes(sign)) return left;
      const at = this.i++;
      const right = level === 0 ? this.sum(1) : this.atom();
      if (left.kind !== "number" || right.kind !== "number") this.fail(`“${sign}” only works between numbers here.`, at, "To calculate with fields, use operators such as $add and $multiply.");
      const a = Number(left.raw), b = Number(right.raw);
      left = { kind: "number", raw: String(sign === "+" ? a + b : sign === "-" ? a - b : sign === "*" ? a * b : a / b), start: left.start, end: right.end };
    }
  }

  private atom(): Node {
    if (++this.depth > 200) this.fail("This is nested too deeply.");
    try {
      return this.read();
    } finally {
      this.depth--;
    }
  }

  private read(): Node {
    const ch = this.peek(), start = this.i;
    const done = <T extends object>(node: T) => ({ ...node, start, end: this.i });
    if (ch === "{") { this.i++; return this.object(start); }
    if (ch === "[") { this.i++; const items = this.list("]"); return done({ kind: "array" as const, items }); }
    if (ch === '"' || ch === "'" || ch === "`") { const value = this.string(); return done({ kind: "string" as const, value }); }
    if (ch === "(") { this.i++; const inner = this.value(); this.expect(")", "to close this bracket"); return { ...inner, start, end: this.i }; }
    if (ch === "-" || ch === "+") {
      this.i++;
      const inner = this.atom();
      if (inner.kind !== "number") this.fail(`“${ch}” only works in front of a number.`, start);
      return done({ kind: "number" as const, raw: ch === "+" ? inner.raw : inner.raw.startsWith("-") ? inner.raw.slice(1) : `-${inner.raw}` });
    }
    if (ch === "/") {
      const end = skipRegex(this.text, start);
      if (end === null) this.fail("This pattern has no closing slash.", start);
      const [, pattern, flags] = /^\/([\s\S]*)\/([a-z]*)$/i.exec(this.text.slice(start, end))!;
      this.i = end;
      return done({ kind: "regex" as const, pattern, flags });
    }
    const number = match(NUMBER, this.text, start);
    if (number) {
      this.i += number.length;
      if (match(NAME, this.text, this.i)) this.fail("A number can't be followed by a letter.", this.i, "Put quotes around it if it's text.");
      const raw = number.replaceAll("_", "");
      return done({ kind: "number" as const, raw: /^0x/i.test(raw) ? String(Number(raw)) : raw });
    }
    const word = this.name();
    if (!word) this.fail(ch ? `“${ch}” can't start a value.` : "A value is missing here.", start);
    if (word === "true" || word === "false") return done({ kind: "literal" as const, value: word === "true" });
    if (word === "null" || word === "undefined") return done({ kind: "literal" as const, value: null });
    if (word === "NaN" || word === "Infinity") return done({ kind: "number" as const, raw: word });
    if (word === "new") {
      const made = this.read();
      if (made.kind !== "make") this.fail("“new” only works with types such as Date and ObjectId.", start);
      return { ...made, start };
    }
    if (word === "Date" && this.take(".")) {
      if (this.name() !== "now") this.fail("Only Date.now() is available.", start);
      this.expect("(", "after Date.now");
      this.expect(")", "after Date.now(");
      return done({ kind: "number" as const, raw: String(Date.now()) });
    }
    if (Object.hasOwn(MAKERS, word) && this.peek() === "(") {
      this.i++;
      const args = this.list(")");
      return done({ kind: "make" as const, type: MAKERS[word], args });
    }
    if (word === "function" || this.peek() === "(" || this.text.startsWith("=>", this.i)) this.fail("Functions can't be used here.", start, ONE_AT_A_TIME);
    this.fail(`“${word}” isn't a value.`, start, `If it's text, write "${word}" in quotes.`);
  }

  private object(start: number): Node {
    const entries: { key: string; value: Node; start: number }[] = [];
    while (!this.take("}")) {
      const ch = this.peek(), at = this.i;
      let key: string | null;
      if (ch === '"' || ch === "'" || ch === "`") key = this.string();
      else if (/\d/.test(ch)) { key = match(NUMBER, this.text, at); this.i += key!.length; }
      else key = this.name();
      if (key === null) this.fail(ch ? `Expected a field name, but found “${ch}”.` : "This object has no closing “}”.", at);
      if (this.peek() === ".") this.fail(`Put quotes around a path: "${key}.…".`, at);
      this.expect(":", `after “${key}”`);
      entries.push({ key, value: this.value(), start: at });
      if (!this.take(",") && this.peek() !== "}") this.expect("}", "or a comma in this object");
    }
    return { kind: "object", entries, start, end: this.i };
  }

  command(): Command {
    this.space();
    const start = this.i, first = this.name();
    if (first === "show") return this.show(start);
    if (first === "use") this.fail("“use” has no effect here, because every statement runs on its own.", start, "Switch database in the top bar.");
    if (first !== "db") {
      const what = first ?? this.text[start];
      this.fail(what ? `A statement starts with “db”, not “${what}”.` : "There is no statement to run.", start, ONE_AT_A_TIME);
    }
    const path: string[] = [];
    let at = this.i;
    for (;;) {
      if (this.take("[")) {
        if (!`"'\``.includes(this.peek() || " ")) this.fail("Expected the name of a collection in quotes.");
        path.push(this.string());
        this.expect("]", "after the name");
      } else if (this.take(".")) {
        this.space();
        at = this.i;
        const part = this.name();
        if (!part) this.fail("A name is missing after the dot.", at);
        path.push(part);
      } else break;
      if (this.peek() !== "(") continue;
      // What comes just before the bracket is a method. The rest is the collection.
      const call = this.call(path.pop()!, at);
      if (!path.length && call.name === "getSiblingDB") this.fail("Each connection opens one database.", at, "Switch database in the top bar, or use $lookup and $unionWith to read another one.");
      if (!path.length && call.name === "getCollection") {
        const name = call.args[0];
        if (call.args.length !== 1 || name.kind !== "string") this.fail("getCollection() needs the name of a collection in quotes.", call.start);
        path.push(name.value);
        const next = this.peek();
        if (next !== "." && next !== "[") this.fail("What should happen with this collection?", this.i, 'Add a method, such as .find({}).');
        continue;
      }
      return this.chain(start, path.length ? path.join(".") : null, call);
    }
    this.fail(path.length ? `What should happen with “${path.join(".")}”?` : "“db” needs a collection after it.", this.i, "Add a method, such as .find({}).");
  }

  private call(name: string, start: number): Call {
    this.expect("(", `after “${name}”`);
    const args = this.list(")");
    return { name, args, start, end: this.i };
  }

  private chain(start: number, collection: string | null, first: Call): Command {
    const calls = [first];
    let end = this.i;
    while (this.take(".")) {
      this.space();
      const at = this.i, name = this.name();
      if (!name) this.fail("A method is missing after the dot.", at);
      if (this.peek() !== "(") this.fail(`“${name}” needs brackets after it: ${name}().`, this.i);
      calls.push(this.call(name, at));
      end = this.i;
    }
    this.finish();
    return { collection, calls, start, end };
  }

  private show(start: number): Command {
    const at = (this.space(), this.i), what = this.name();
    const name = what === "collections" || what === "tables" ? "getCollectionNames" : what === "dbs" || what === "databases" ? "listDatabases" : null;
    if (!name) this.fail("Only “show collections” and “show dbs” are available.", at);
    const end = this.i;
    this.finish();
    return { collection: null, calls: [{ name, args: [], start, end }], start, end };
  }

  private finish() {
    this.take(";");
    if (this.peek()) this.fail(`The statement should end before “${this.found()}”.`, this.i, ONE_AT_A_TIME);
  }
}

/** Reads one statement. Throws a ShellSyntaxError that points at the first thing it can't read. */
export const parseCommand = (text: string): Command => new Parser(text).command();

/** Reads one value, such as a filter. */
export function parseValue(text: string): Node {
  const parser = new Parser(text);
  const value = parser.value();
  if (parser.peek()) parser.fail(`Expected the value to end before “${parser.found()}”.`);
  return value;
}

const STARTS = /(?:db\s*[.[]|show\s+\w|use\s+\w)/y;

/**
 * Splits a script. A semicolon ends a statement, and so does a new line that begins with "db",
 * because in the shell most people leave the semicolon out.
 */
export function splitShell(text: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  let first = -1, last = -1, depth = 0, valueNext = true;
  const push = () => {
    if (first >= 0) out.push({ text: text.slice(first, last), start: first, end: last });
    first = last = -1;
    depth = 0;
    valueNext = true;
  };
  for (let i = 0; i < text.length; ) {
    if (/\s/.test(text[i])) { i++; continue; }
    const comment = skipComment(text, i);
    if (comment !== null) { i = comment; continue; }
    if (text[i] === ";" && depth === 0) { push(); i++; continue; }
    if (depth === 0 && first >= 0 && text.slice(last, i).includes("\n") && match(STARTS, text, i)) push();
    if (first < 0) first = i;
    const ch = text[i], word = match(NAME, text, i);
    const quoted: number | null = skipString(text, i) ?? (valueNext ? skipRegex(text, i) : null);
    if (quoted !== null) i = quoted;
    else if (word) i += word.length;
    else {
      if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
      i++;
    }
    valueNext = quoted === null && !word && "([{,:;=!&|?".includes(ch);
    last = i;
  }
  push();
  return out;
}
