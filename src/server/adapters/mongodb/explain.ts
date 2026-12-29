import "server-only";
import { toShell } from "@/shared/mongo/print";
import type { Cell } from "@/shared/browse";
import type { Doc } from "./values";

const n = (v: unknown) => Number(v ?? 0).toLocaleString("en");
const many = (v: unknown, one: string, more = `${one}s`) => `${n(v)} ${Number(v) === 1 ? one : more}`;
const isDoc = (v: unknown): v is Doc => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const filled = (v: unknown): v is Doc => isDoc(v) && Object.keys(v).length > 0;

const MEANING: Record<string, string> = {
  COLLSCAN: "reads every document", IDHACK: "finds one document by its _id", EXPRESS_IXSCAN: "finds one document through an index", EXPRESS_CLUSTERED_IXSCAN: "finds one document by its _id",
  FETCH: "loads the documents", COUNT_SCAN: "counts index entries", RECORD_STORE_FAST_COUNT: "uses the stored count", EOF: "finds nothing without looking", CLUSTERED_IXSCAN: "reads a range of documents in _id order",
};

/** One step of a plan and what it was given. The details go on lines of their own. */
function describe(stage: Doc): string[] {
  const name = String(stage.stage), index = stage.indexName ? ` ${stage.indexName}` : "";
  const extra = name === "LIMIT" || name === "SKIP" ? ` ${n(stage.limitAmount ?? stage.skipAmount)}` : name === "SORT" && stage.sortPattern ? ` by ${toShell(stage.sortPattern, Infinity)}` : /IXSCAN|_SCAN/.test(name) && stage.keyPattern ? `${index} on ${toShell(stage.keyPattern, Infinity)}` : index;
  const ran = stage.nReturned === undefined ? "" : `  (returned ${n(stage.nReturned)}${stage.keysExamined === undefined ? "" : `, read ${many(stage.keysExamined, "index entry", "index entries")}`}${stage.docsExamined === undefined ? "" : `, read ${many(stage.docsExamined, "document")}`})`;
  const lines = [`${name}${extra}${MEANING[name] ? `: ${MEANING[name]}` : ""}${ran}`];
  if (filled(stage.indexBounds)) for (const [field, bounds] of Object.entries(stage.indexBounds)) lines.push(`range: ${field} ${(Array.isArray(bounds) ? bounds : [bounds]).map(String).slice(0, 5).join(", ")}${Array.isArray(bounds) && bounds.length > 5 ? ", …" : ""}`);
  if (filled(stage.filter)) lines.push(`filter: ${toShell(stage.filter, Infinity).slice(0, 400)}`);
  if (filled(stage.transformBy)) lines.push(`fields: ${toShell(stage.transformBy, Infinity).slice(0, 400)}`);
  return lines;
}

const below = (stage: Doc): Doc[] => [stage.inputStage, ...((stage.inputStages as unknown[]) ?? []), stage.outerStage, stage.innerStage, stage.thenStage, stage.elseStage].filter(isDoc);

type Tree = { lines: string[]; children: Tree[] };
const toTree = (stage: Doc): Tree => ({ lines: describe(stage), children: below(stage).map(toTree) });

/** The steps that read. With numbers when the query really ran. */
function reading(part: Doc): Tree | null {
  const planner = part.queryPlanner as Doc | undefined, ran = (part.executionStats as Doc | undefined)?.executionStages as Doc | undefined;
  const plan = planner?.winningPlan as Doc | undefined;
  if (Array.isArray(plan?.shards)) return { lines: [`${plan.stage ?? "SHARDS"}: asks ${many(plan.shards.length, "shard")}`], children: (plan.shards as Doc[]).map((s) => ({ lines: [`Shard ${s.shardName}`], children: [reading({ queryPlanner: s })].filter((t): t is Tree => t !== null) })) };
  // Plans of the newer engine list its inner workings, so the plan itself is easier to read there.
  if (ran && !("slotBasedPlan" in (plan ?? {})) && ran.stage && isDoc(ran)) return toTree(ran);
  const tree = (plan?.queryPlan ?? plan) as Doc | undefined;
  return tree?.stage ? toTree(tree) : null;
}

/** The stages of a pipeline are drawn upside down: the last one on top, and what it works on below, as in every other plan. */
function pipeline(stages: Doc[]): Tree | null {
  let tree: Tree | null = null;
  for (const stage of stages) {
    const [name] = Object.keys(stage).filter((k) => k.startsWith("$")), what = stage[name];
    if (name === "$cursor") { tree = reading(what as Doc); continue; }
    const lines = [`${name} ${toShell(what, Infinity)}`.slice(0, 400) + (stage.nReturned === undefined ? "" : `  (returned ${n(stage.nReturned)})`)];
    tree = { lines, children: tree ? [tree] : [] };
  }
  return tree;
}

/** EXPLAIN's answer is hundreds of lines of JSON. This is the part that tells why a query is slow. */
export function drawPlan(explained: Doc): Cell[][] {
  const out: string[] = [];
  const draw = ({ lines, children }: Tree, depth: number) => {
    const [first, ...rest] = lines, pad = "  ".repeat(depth);
    out.push(`${pad}${depth ? "-> " : ""}${first}`, ...rest.map((l) => `${pad}${depth ? "     " : "  "}${l}`));
    for (const child of children) draw(child, depth + 1);
  };
  const parts: [string | null, Doc][] = isDoc(explained.shards) ? Object.entries(explained.shards as Doc).map(([name, part]) => [`Shard ${name}`, part as Doc]) : [[null, explained]];
  for (const [title, part] of parts) {
    if (title) out.push(title);
    const tree = Array.isArray(part.stages) ? pipeline(part.stages as Doc[]) : reading(part);
    if (tree) draw(tree, title ? 1 : 0);
    const cursor = Array.isArray(part.stages) ? ((part.stages as Doc[]).find((s) => s.$cursor)?.$cursor as Doc | undefined) : part;
    const stats = (part.executionStats ?? cursor?.executionStats) as Doc | undefined;
    if (stats?.nReturned !== undefined) out.push("", `Read ${many(stats.totalKeysExamined, "index entry", "index entries")} and ${many(stats.totalDocsExamined, "document")} for ${many(stats.nReturned, "result")}, in ${n(stats.executionTimeMillis)} ms`);
  }
  return (out.length ? out : JSON.stringify(explained, null, 2).split("\n")).map((line) => [line]);
}
