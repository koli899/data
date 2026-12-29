"use client";
import { ArrowUpRight } from "lucide-react";
import { useMemo } from "react";
import type { Cell } from "@/shared/browse";
import type { RelationMeta } from "@/shared/metadata";

const SHOWN = 12;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The text of one id. MongoDB's own ids come wrapped, as in { "$oid": "..." }. */
const idText = (value: Json): string | null => {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const [[key, inner] = [], more] = Object.entries(value);
  return !more && /^\$(oid|uuid|numberLong|numberDecimal)$/.test(key ?? "") && typeof inner === "string" ? inner : null;
};
/** Every value at the end of a path. A list on the way counts for each of its items, as it does in MongoDB. */
function valuesAt(value: Json, path: string[]): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => valuesAt(item, path));
  if (!path.length) { const id = idText(value); return id === null ? [] : [id]; }
  return value !== null && typeof value === "object" && Object.hasOwn(value, path[0]) ? valuesAt(value[path[0]], path.slice(1)) : [];
}

/** References inside a field: a list of ids, or ids deeper in an object or in every item of a list. */
function insideOf(relations: Iterable<RelationMeta>, column: string, value: Cell) {
  if (value === null || !/^[[{]/.test(value)) return [];
  const inside = [...relations].filter((r) => r.sourceColumns.length === 1 && (r.sourceColumns[0] === column || r.sourceColumns[0].startsWith(`${column}.`)));
  if (!inside.length) return [];
  try {
    const parsed = JSON.parse(value) as Json;
    return inside.map((relation) => ({ relation, ids: [...new Set(valuesAt(parsed, relation.sourceColumns[0].split(".").slice(column.split(".").length)))] })).filter((r) => r.ids.length);
  } catch {
    // Cut for transport, so it can't be read. The whole value loads when it's opened.
    return [];
  }
}

/** Ways on to the documents that a field refers to from the inside. */
export function References({ relations, column, value, onOpen }: { relations: Map<string, RelationMeta> | undefined; column: string; value: Cell; onOpen: (tableId: string, key: Record<string, string>) => void }) {
  const found = useMemo(() => insideOf(relations?.values() ?? [], column, value), [relations, column, value]);
  return found.map(({ relation, ids }) => (
    <div key={relation.id} className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-ink-3"><span className="font-mono">{relation.sourceColumns[0]}</span> in {relation.target}</span>
      {ids.slice(0, SHOWN).map((id) => (
        <button key={id} type="button" title={`Open ${id}`} onClick={() => onOpen(relation.target, { [relation.targetColumns[0]]: id })} className="inline-flex h-6 max-w-52 items-center gap-1 rounded-md bg-verdigris-soft px-1.5 font-mono text-2xs text-verdigris hover:underline pointer-coarse:h-9 pointer-coarse:px-2.5">
          <span className="truncate">{id.length > 14 ? `…${id.slice(-8)}` : id}</span><ArrowUpRight className="size-3 shrink-0" />
        </button>
      ))}
      {ids.length > SHOWN && <span className="text-ink-3">and {ids.length - SHOWN} more</span>}
    </div>
  ));
}
