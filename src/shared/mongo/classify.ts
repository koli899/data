import { parseCommand, splitShell, type Command, type Node } from "./parse";
import type { StatementKind } from "../sql";

/** Methods the app can run, by what they do. Anything else is refused by name. */
const READS = new Set("find findOne aggregate countDocuments estimatedDocumentCount count distinct getIndexes stats dataSize storageSize totalIndexSize totalSize isCapped explain".split(" "));
const WRITES = new Set("insertOne insertMany updateOne updateMany replaceOne deleteOne deleteMany findOneAndUpdate findOneAndReplace findOneAndDelete bulkWrite createIndex createIndexes dropIndex dropIndexes hideIndex unhideIndex drop renameCollection".split(" "));
const DB_READS = new Set("getCollectionNames getCollectionInfos listDatabases stats version serverStatus hello getName aggregate runCommand adminCommand".split(" "));
const DB_WRITES = new Set("createCollection createView runCommand".split(" "));
/** What runCommand may send. find and aggregate have methods of their own, with limits. */
export const READ_COMMANDS = new Set("ping hello buildInfo collStats dbStats dataSize count distinct listCollections listIndexes connectionStatus serverStatus hostInfo explain validateDBMetadata listDatabases top".split(" "));
export const WRITE_COMMANDS = new Set("collMod create createIndexes drop dropIndexes".split(" "));

export const isMethod = (command: Pick<Command, "collection">, name: string) =>
  command.collection === null ? DB_READS.has(name) || DB_WRITES.has(name) : READS.has(name) || WRITES.has(name);

/** Stages that save their result instead of returning it. Looked for everywhere, not only where the server allows them. */
export function savesResult(node: Node): "$out" | "$merge" | null {
  if (node.kind === "array") for (const item of node.items) { const found = savesResult(item); if (found) return found; }
  if (node.kind === "object") {
    for (const { key, value } of node.entries) {
      if (key === "$out" || key === "$merge") return key;
      const found = savesResult(value);
      if (found) return found;
    }
  }
  if (node.kind === "make") for (const arg of node.args) { const found = savesResult(arg); if (found) return found; }
  return null;
}

/** The call that does the work: explain() only wraps it. */
export const mainCall = (command: Command) => (command.calls[0].name === "explain" && command.calls[1] ? command.calls[1] : command.calls[0]);
const isEmpty = (node: Node | undefined) => node === undefined || (node.kind === "object" && !node.entries.length);
/** The first word of a command document names the command. */
export const commandName = (node: Node | undefined) => (node?.kind === "object" ? node.entries[0]?.key ?? "" : node?.kind === "string" ? node.value : "");

export function classifyCommand(command: Command): StatementKind {
  const call = mainCall(command), explains = command.calls.some((c) => c.name === "explain");
  const saves = call.args.map(savesResult).find(Boolean) ?? null;
  const runs = call.name === "runCommand" || call.name === "adminCommand";
  const verb = runs ? commandName(call.args[0]) || call.name : call.name;
  const known = command.collection === null ? DB_READS : READS;
  const readOnly = runs ? READ_COMMANDS.has(verb) && !saves : known.has(call.name) && !saves;
  const destructive = !explains && (/^drop/.test(verb) || (/^(deleteMany|updateMany)$/.test(verb) && isEmpty(call.args[0])) || (verb === "renameCollection" && call.args[1]?.kind === "literal" && call.args[1].value === true) || saves === "$out");
  return { verb: saves ? `aggregate ${saves}` : verb, readOnly, cursorable: false, destructive };
}

/** Text that can't be read counts as harmless here, because the server reads it again before running and stops at the same place. */
export function classifyShell(text: string): StatementKind {
  try {
    return classifyCommand(parseCommand(text));
  } catch {
    return { verb: "", readOnly: true, cursorable: false, destructive: false };
  }
}

/** The same statement, asking how it would run. The method goes on the end, before any comment. */
export function explainShell(text: string): string {
  try {
    const command = parseCommand(text);
    return command.calls.some((c) => c.name === "explain") ? text : /^(find|aggregate)$/.test(command.calls[0].name) ? `${text.slice(0, command.end)}.explain()` : `${text.slice(0, command.calls[0].start)}explain().${text.slice(command.calls[0].start, command.end)}`;
  } catch {
    return text;
  }
}

export { splitShell };
