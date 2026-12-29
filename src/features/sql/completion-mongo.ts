import { formatCompact } from "@/shared/format";
import type { ColumnMeta, DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { shellCollection, shellKey } from "@/shared/mongo/print";
import { skipComment, skipRegex, skipString, splitShell } from "@/shared/mongo/parse";
import type { Suggestion } from "./completion";

/** `$0` is where the cursor ends up. The $ of an operator needs a backslash, or the editor takes it for such a place. */
const METHODS: [string, string, string][] = [
  ["find", "find({ $0 })", "Read documents"], ["aggregate", "aggregate([\n  { $0 }\n])", "Group, join and calculate"], ["countDocuments", "countDocuments({ $0 })", "Count documents"], ["distinct", 'distinct("$0")', "All values of a field"],
  ["findOne", "findOne({ $0 })", "Read one document"], ["getIndexes", "getIndexes()", "List indexes"], ["stats", "stats()", "Size and counts"], ["explain", "explain().find({ $0 })", "See how a query runs"],
  ["insertOne", "insertOne({ $0 })", "Add a document"], ["insertMany", "insertMany([\n  { $0 }\n])", "Add documents"], ["updateOne", "updateOne({ $1 }, { \\$set: { $0 } })", "Change a document"], ["updateMany", "updateMany({ $1 }, { \\$set: { $0 } })", "Change documents"],
  ["replaceOne", "replaceOne({ $1 }, { $0 })", "Replace a document"], ["deleteOne", "deleteOne({ $0 })", "Remove a document"], ["deleteMany", "deleteMany({ $0 })", "Remove documents"], ["createIndex", "createIndex({ $0: 1 })", "Add an index"], ["dropIndex", 'dropIndex("$0")', "Remove an index"],
];
const CURSOR: [string, string, string][] = [
  ["sort", "sort({ $0: -1 })", "Order, -1 for descending"], ["limit", "limit(${0:10})", "Keep the first ones"], ["skip", "skip(${0:10})", "Leave out the first ones"], ["project", "project({ $0: 1 })", "Choose fields"], ["count", "count()", "Count instead of reading"], ["explain", 'explain("executionStats")', "See how it runs"],
];
const ON_DB: [string, string, string][] = [["getCollection", 'getCollection("$0")', "A collection by name"], ["getCollectionNames", "getCollectionNames()", "List collections"], ["stats", "stats()", "Size of the database"], ["createCollection", 'createCollection("$0")', "Add a collection"], ["createView", 'createView("${1:name}", "${2:collection}", [\n  { $0 }\n])', "Save a pipeline as a view"], ["runCommand", "runCommand({ $0 })", "Send a command"]];

const doc = (name: string, inner = "{ $0 }") => [name, `\\${name}: ${inner}`] as const;
const STAGES = [doc("$match"), doc("$group", "{ _id: \"\\$$1\", ${2:total}: { \\$sum: ${0:1} } }"), doc("$sort", "{ $0: -1 }"), doc("$project", "{ $0: 1 }"), doc("$limit", "${0:10}"), doc("$unwind", '"\\$$0"'),
  doc("$lookup", '{ from: "$1", localField: "$2", foreignField: "_id", as: "${3:joined}" }$0'), doc("$set"), doc("$count", '"${0:count}"'), doc("$sample", "{ size: ${0:100} }"), doc("$skip", "${0:10}"), doc("$sortByCount", '"\\$$0"'), doc("$bucketAuto", '{ groupBy: "\\$$1", buckets: ${0:5} }'),
  doc("$facet"), doc("$unset", '"$0"'), doc("$replaceWith", '"\\$$0"'), doc("$setWindowFields"), doc("$graphLookup"), doc("$unionWith", '"$0"'), doc("$out", '"$0"'), doc("$merge", '"$0"')];
const TESTS = [doc("$eq", "$0"), doc("$ne", "$0"), doc("$gt", "$0"), doc("$gte", "$0"), doc("$lt", "$0"), doc("$lte", "$0"), doc("$in", "[$0]"), doc("$nin", "[$0]"), doc("$exists", "${0:true}"), doc("$regex", '"$0"'), doc("$type", '"$0"'), doc("$elemMatch"), doc("$size", "$0"), doc("$all", "[$0]"), doc("$not")];
const COMBINE = [doc("$or", "[{ $0 }]"), doc("$and", "[{ $0 }]"), doc("$nor", "[{ $0 }]"), doc("$expr"), doc("$text", '{ \\$search: "$0" }')];
const CHANGES = [doc("$set"), doc("$unset", '{ $0: "" }'), doc("$inc", "{ $0: 1 }"), doc("$push"), doc("$pull"), doc("$addToSet"), doc("$currentDate", "{ $0: true }"), doc("$rename"), doc("$min"), doc("$max"), doc("$setOnInsert")];
const EXPRESSIONS = [..."$sum $avg $min $max $first $last $push $addToSet $count $toString $toDate $toDouble $year $month $size $round $abs $toLower $toUpper $literal $arrayElemAt".split(" ").map((n) => doc(n, "$0")), ..."$add $subtract $multiply $divide $concat $ifNull $eq $ne $gt $gte $lt $lte $and $or $in".split(" ").map((n) => doc(n, "[$0]")),
  doc("$dateTrunc", '{ date: "\\$$1", unit: "${0:month}" }'), doc("$dateToString", '{ date: "\\$$1", format: "${0:%Y-%m-%d}" }'), doc("$cond", "{ if: $1, then: $2, else: $0 }"), doc("$map", '{ input: "\\$$1", in: $0 }'), doc("$filter", '{ input: "\\$$1", cond: $0 }')];

type Frame = { open: "(" | "[" | "{"; /** The method, or the key this belongs to. */ owner: string; key: string | null; /** A name is expected next, not a value. */ naming: boolean; from: string | null };

/** Follows the brackets up to the cursor. Good enough for a statement that isn't finished, which a real parser would refuse. */
function read(text: string): { frames: Frame[]; quoted: string | null; tail: string } {
  const frames: Frame[] = [];
  let last = "", word = "", i = 0;
  while (i < text.length) {
    const top = frames.at(-1), ch = text[i];
    const comment = skipComment(text, i);
    if (comment !== null) { i = comment; continue; }
    const string = skipString(text, i);
    if (string !== null) {
      // No closing quote before the cursor: it's inside this text.
      if (string >= text.length && (text[string - 1] !== ch || string - i < 2)) return { frames, quoted: text.slice(i + 1), tail: last };
      word = text.slice(i + 1, string - 1);
      if (top?.key === "from" && !top.naming) top.from = word;
      last = "value"; i = string; continue;
    }
    if (ch === "/" && !/\w|value/.test(last)) { const end = skipRegex(text, i); if (end !== null) { last = "value"; i = end; continue; } }
    const name = /^[\w$]+/.exec(text.slice(i, i + 100))?.[0];
    if (name) { word = name; last = "word"; i += name.length; continue; }
    if (ch === "(" || ch === "[" || ch === "{") frames.push({ open: ch, owner: ch === "(" ? word : (top?.key ?? (top?.open === "{" ? "" : top?.owner ?? "")), key: null, naming: ch === "{", from: null });
    else if (ch === ")" || ch === "]" || ch === "}") frames.pop();
    else if (ch === ":" && top) { top.key = word; top.naming = false; }
    else if (ch === "," && top) { top.key = null; top.naming = top.open === "{"; }
    if (!/\s/.test(ch)) last = ch;
    i++;
  }
  return { frames, quoted: null, tail: last };
}

const START = /^\s*db\s*(?:\.\s*getCollection\s*\(\s*["'`]([^"'`]+)["'`]\s*\)|\[\s*["'`]([^"'`]+)["'`]\s*\]|\.\s*([\w$]+(?:\.[\w$]+)*?))\s*\.\s*(?:explain\s*\([^)]*\)\s*\.\s*)?([\w$]+)\s*\(/;

const kindOf = (list: readonly (readonly [string, string])[], rank: number, detail = ""): Suggestion[] => list.map(([label, insert], i) => ({ label, insert, kind: "operator", detail, rank: rank + i / 1000 }));
const methods = (list: [string, string, string][], rank: number): Suggestion[] => list.map(([label, insert, detail], i) => ({ label, insert, kind: "function", detail, rank: rank + i / 1000 }));
const describe = (c: ColumnMeta, t: TableMeta) => `${c.type}  ${t.name}`;

/** Whether the cursor is in a comment between two statements. */
function inComment(text: string, from: number, offset: number): boolean {
  for (let i = from; i < offset; i++) {
    const end = skipComment(text, i);
    if (end === null) continue;
    if (offset <= end) return true;
    i = end - 1;
  }
  return false;
}

/** Suggestions for the cursor, and how many characters before it they replace. */
export function completeShell(snapshot: DatabaseSnapshot, text: string, offset: number): { items: Suggestion[]; typed: number } {
  const statements = splitShell(text), statement = statements.find((s) => offset >= s.start && offset <= s.end + 1);
  if (!statement && inComment(text, statements.findLast((s) => s.end < offset)?.end ?? 0, offset)) return { items: [], typed: 0 };
  const before = text.slice(statement ? Math.min(statement.start, offset) : offset, offset);
  const typed = /[\w$.]*$/.exec(before)![0];
  const collections = (quoted: boolean, rank = 0): Suggestion[] => snapshot.tables.map((t, i) => ({
    label: t.name, insert: quoted ? t.name : shellCollection(t.name).replace(/^db\./, ""), kind: "table", detail: `${t.kind === "view" ? "View" : t.kind === "timeseries" ? "Time series" : "Collection"}${t.rowEstimate !== null ? `, ${formatCompact(t.rowEstimate)} documents` : ""}`, rank: rank + i / 1000,
  }));
  const { frames, quoted, tail } = read(before);

  if (!frames.length) {
    if (quoted !== null) return { items: [], typed: 0 };
    if (/^\s*(?:d|db)?$/.test(before)) return { items: [{ label: "db", insert: "db.", kind: "keyword", detail: "This database", rank: 0 }, { label: "show collections", insert: "show collections", kind: "keyword", detail: "", rank: 1 }], typed: typed.length };
    const after = /^\s*db\s*\.\s*([\w$.]*)$/.exec(before);
    if (after) {
      const path = after[1], owner = snapshot.tables.find((t) => path.startsWith(`${t.name}.`));
      if (owner) return { items: methods(METHODS, 0), typed: path.length - owner.name.length - 1 };
      return { items: [...collections(false), ...methods(ON_DB, 2)], typed: path.length };
    }
    // After a finished call comes a method of the cursor, and after getCollection("...") one of the collection.
    const name = /[\w$]*$/.exec(before)![0], lead = before.slice(0, before.length - name.length).trimEnd();
    if (!lead.endsWith(".")) return { items: [], typed: 0 };
    return { items: /getCollection\s*\([^)]*\)\s*\.$|\]\s*\.$/.test(lead) ? methods(METHODS, 0) : START.test(before) ? methods(CURSOR, 0) : [], typed: name.length };
  }

  const start = START.exec(before), method = start?.[4] ?? "", table = snapshot.tables.find((t) => t.name === (start?.[1] ?? start?.[2] ?? start?.[3]));
  const here = frames.at(-1)!, pipeline = method === "aggregate" || frames[0].owner === "createView";
  if (frames[0].owner === "getCollection" && quoted !== null && frames.length === 1) return { items: collections(true), typed: quoted.length };
  // The stage this is in: the first key that starts with $ on the way in.
  const stage = pipeline ? (frames.find((f) => f.key?.startsWith("$"))?.key ?? "") : "";
  const inTest = !here.owner.startsWith("$") && here.owner !== "" && here.open === "{" && frames.length > 2;

  if (here.open === "{" && here.naming) {
    const fields = (rank: number): Suggestion[] => (table?.columns ?? []).map((c, i) => ({ label: c.name, insert: quoted !== null ? c.name : `${shellKey(c.name)}: `, kind: "column", detail: describe(c, table!), rank: rank + i / 1000 }));
    const operators = (list: readonly (readonly [string, string])[], rank: number) => (quoted !== null ? list.map(([label], i): Suggestion => ({ label, insert: label, kind: "operator", detail: "", rank: rank + i / 1000 })) : kindOf(list, rank));
    const size = quoted !== null ? quoted.length : typed.length;
    if (pipeline && !stage && frames.length <= 3) return { items: operators(STAGES, 0), typed: size };
    if (stage === "$lookup" && here.owner === "$lookup") return { items: ["from", "localField", "foreignField", "as", "pipeline", "let"].map((k, i) => ({ label: k, insert: `${k}: `, kind: "keyword", detail: "", rank: i })), typed: size };
    if ((stage === "$match" || !pipeline) && inTest) return { items: operators(TESTS, 0), typed: size };
    if (/^(update|findOneAndUpdate)/.test(method) && frames.length === 2 && /,\s*\{[^{}]*$/.test(before)) return { items: operators(CHANGES, 0), typed: size };
    if (pipeline && stage !== "$match" && here.owner !== stage) return { items: [...operators(EXPRESSIONS, 0), ...fields(1)], typed: size };
    return { items: [...fields(0), ...(stage === "$match" || !pipeline ? operators(COMBINE, 1) : pipeline ? operators(EXPRESSIONS, 2) : [])], typed: size };
  }

  // A value. Which ones fit depends on the key before it.
  const key = here.key ?? here.owner, size = quoted !== null ? quoted.length : typed.length;
  const text_ = (label: string, detail: string, rank: number, kind: Suggestion["kind"] = "column"): Suggestion => ({ label, insert: quoted !== null ? label : JSON.stringify(label), kind, detail, rank });
  if (key === "from" || key === "$out" || key === "$unionWith" || key === "coll") return { items: collections(true).map((s) => ({ ...s, insert: quoted !== null ? s.insert : JSON.stringify(s.insert) })), typed: size };
  if (key === "foreignField") { const other = snapshot.tables.find((t) => t.name === here.from); return { items: (other?.columns ?? []).map((c, i) => text_(c.name, describe(c, other!), i)), typed: size }; }
  if (!table) return { items: [], typed: 0 };
  if (key === "localField" || (method === "distinct" && frames.length === 1) || key === "$unset") return { items: table.columns.map((c, i) => text_(c.name, describe(c, table), i)), typed: size };
  const field = table.columns.find((c) => c.name === key) ?? (/^\$(eq|ne|in|nin)$/.test(key) ? table.columns.find((c) => frames.some((f) => f.key === c.name)) : undefined);
  if (field?.enumValues && (stage === "$match" || !pipeline)) return { items: field.enumValues.map((v, i) => text_(v, "Value", i, "keyword")), typed: size };
  if (pipeline && (stage !== "$match" || frames.some((f) => f.key === "$expr"))) {
    const lists = stage === "$unwind";
    return { items: table.columns.map((c, i) => text_(`$${c.name}`, describe(c, table), (lists && c.lists?.at(-1) !== c.name ? 1 : 0) + i / 1000)), typed: size };
  }
  const makers: Suggestion[] = quoted !== null || tail === "value" ? [] : ([["ObjectId", 'ObjectId("$0")'], ["ISODate", 'ISODate("$0")'], ["NumberDecimal", 'NumberDecimal("$0")'], ["true", "true"], ["false", "false"], ["null", "null"]] as const).map(([label, insert], i) => ({ label, insert, kind: "function", detail: "", rank: 3 + i / 1000 }));
  return { items: makers, typed: size };
}
