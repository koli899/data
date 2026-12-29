import { Binary, Braces, Brackets, Calendar, ChartSpline, CircleDot, Eye, Fingerprint, Globe, Hash, Layers, List, Puzzle, Table2, ToggleLeft, Type, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { EngineId, TableKind, TypeFamily } from "@/shared/metadata";
import { capital } from "@/shared/terms";
import { useTerms } from "./terms";

const FAMILY: Record<TypeFamily, [LucideIcon, string]> = {
  text: [Type, "Text"], number: [Hash, "Number"], boolean: [ToggleLeft, "Boolean"], datetime: [Calendar, "Date or time"], json: [Braces, "JSON"],
  uuid: [Fingerprint, "ID"], enum: [List, "Enum"], array: [Brackets, "Array"], binary: [Binary, "Binary"], other: [CircleDot, "Other"],
};
export function TypeGlyph({ family, className }: { family: TypeFamily; className?: string }) {
  const [Icon, label] = FAMILY[family];
  return <Icon aria-label={label} className={cn("size-3.5 shrink-0 text-ink-3", className)} />;
}

const KIND: Record<TableKind, [LucideIcon, string]> = {
  table: [Table2, "Table"], partitioned: [Layers, "Partitioned table"], view: [Eye, "View"], matview: [Eye, "Materialized view"], foreign: [Globe, "Foreign table"], virtual: [Puzzle, "Virtual table"], timeseries: [ChartSpline, "Time series"],
};
export const kindLabel = (kind: TableKind, engine?: EngineId) => (engine === "mongodb" && kind === "table" ? "Collection" : KIND[kind][1]);
export function KindGlyph({ kind, className }: { kind: TableKind; className?: string }) {
  const words = useTerms(), [Icon, name] = KIND[kind];
  const label = kind === "table" ? capital(words.table) : name;
  return <Icon aria-label={label} className={cn("size-3.5 shrink-0 text-ink-3", className)} />;
}

const ENGINE: Record<EngineId, string> = { postgres: "Pg", mysql: "My", mariadb: "Ma", sqlite: "Sq", mssql: "Ms", mongodb: "Mo" };
export function EngineChip({ engine, color, className }: { engine: EngineId; color?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-2xs font-semibold text-white", className)}
      style={{ background: color ? `var(--series-${color})` : "var(--series-other)" }}
    >
      {ENGINE[engine]}
    </span>
  );
}
