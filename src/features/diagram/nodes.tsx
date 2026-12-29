"use client";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { ArrowUpRight, KeyRound } from "lucide-react";
import { memo } from "react";
import { KindGlyph, TypeGlyph } from "@/components/db/glyphs";
import { useTerms } from "@/components/db/terms";
import { cn } from "@/lib/utils";
import { formatBytes, plural, shortType } from "@/shared/format";
import { capital } from "@/shared/terms";
import { FOOT, HEAD, ROW, type DiagramNode } from "./model";
import { useLit } from "./lit";

type Of<T extends DiagramNode["type"]> = NodeProps<Extract<DiagramNode, { type?: T }>>;

/** React Flow needs handles to accept an edge. Ours are invisible; edges compute their own ends. */
const Anchors = () => (
  <>
    <Handle type="source" position={Position.Right} isConnectable={false} className="!pointer-events-none !opacity-0" />
    <Handle type="target" position={Position.Left} isConnectable={false} className="!pointer-events-none !opacity-0" />
  </>
);

export const TableNode = memo(function TableNode({ id, data, width }: Of<"table">) {
  const { table, color, columns, hiddenCount, foreign, compact } = data;
  const { dim, picked, columns: litColumns } = useLit(id);
  const words = useTerms(), link = capital(words.link);
  return (
    <div
      className={cn(
        "diagram-node group h-full w-full overflow-hidden rounded-lg bg-raised text-left shadow-[0_0_0_1px_var(--line-strong),var(--shadow-lift)] transition-[opacity,box-shadow] duration-200",
        dim && "opacity-25",
        picked && "shadow-[0_0_0_2px_var(--verdigris),var(--shadow-pop)]",
      )}
    >
      <Anchors />
      <div className="flex items-center gap-2 px-2.5" style={{ height: compact || !columns.length ? "100%" : HEAD, background: `color-mix(in oklab, ${color} 13%, var(--raised))` }}>
        <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{table.name}</span>
        <KindGlyph kind={table.kind} />
      </div>
      {columns.length > 0 && (
        <ul className="diagram-near border-t border-line pt-[3px]">
          {columns.map((c) => {
            const primary = table.primaryKey.includes(c.name);
            return (
              <li key={c.name} style={{ height: ROW }} className={cn("flex items-center gap-1.5 px-2.5 text-xs", litColumns?.has(c.name) && "bg-verdigris-soft")}>
                {primary ? <KeyRound aria-label="Primary key" className="size-3.5 shrink-0 text-copper" /> : foreign.has(c.name) ? <ArrowUpRight aria-label={link} className="size-3.5 shrink-0 text-verdigris" /> : <TypeGlyph family={c.family} className="opacity-60" />}
                <span className={cn("truncate", (primary || foreign.has(c.name)) && "font-medium")}>{c.name}</span>
                {primary && foreign.has(c.name) && <ArrowUpRight aria-label={link} className="-ml-1 size-3 shrink-0 text-verdigris" />}
                <span className="ml-auto max-w-[8.5rem] shrink-0 truncate pl-2 font-mono text-2xs text-ink-3">{shortType(c.type)}{c.nullable && "?"}</span>
              </li>
            );
          })}
        </ul>
      )}
      {hiddenCount > 0 && <button type="button" data-expand={id} style={{ height: FOOT }} className="nodrag diagram-near mt-1 w-full border-t border-line text-xs text-ink-3 hover:bg-hover hover:text-ink">{plural(hiddenCount, `more ${words.column}`)}</button>}
      {columns.length > 0 && (
        <div className="diagram-far absolute inset-0 items-center justify-center rounded-lg bg-raised p-2" style={{ background: `color-mix(in oklab, ${color} 20%, var(--raised))` }}>
          <span className="whitespace-nowrap font-semibold leading-none" style={{ fontSize: Math.min(34, (width ?? 200) / (table.name.length * 0.58)) }}>{table.name}</span>
        </div>
      )}
    </div>
  );
});

export const SchemaNode = memo(function SchemaNode({ id, data }: Of<"schema">) {
  const { dim, picked } = useLit(id);
  const words = useTerms();
  return (
    <div className={cn("diagram-node h-full w-full overflow-hidden rounded-xl p-3 text-left transition-[opacity,box-shadow] duration-200", dim && "opacity-25")}
      style={{ background: `color-mix(in oklab, ${data.color} 12%, var(--raised))`, boxShadow: picked ? "0 0 0 2px var(--verdigris)" : `0 0 0 1px color-mix(in oklab, ${data.color} 45%, var(--line))` }}>
      <Anchors />
      <p className="flex items-center gap-2 text-base font-semibold"><span className="size-2.5 rounded-[3px]" style={{ background: data.color }} />{data.name}</p>
      <p className="mt-0.5 text-xs text-ink-2">{[plural(data.tables, words.table), data.views > 0 && plural(data.views, "view"), formatBytes(data.bytes)].filter(Boolean).join(", ")}</p>
      <ul className="mt-2 text-xs leading-5 text-ink-2">
        {data.largest.map((t) => <li key={t} className="truncate">{t}</li>)}
        {data.tables + data.views > data.largest.length && <li>{data.tables + data.views - data.largest.length} more</li>}
      </ul>
    </div>
  );
});

export const RegionNode = memo(function RegionNode({ data }: Of<"region">) {
  return (
    <div className="pointer-events-none h-full w-full rounded-2xl" style={{ background: `color-mix(in oklab, ${data.color} 6%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${data.color} 22%, transparent)` }}>
      <p className="diagram-region-label absolute bottom-full left-1 mb-1.5 whitespace-nowrap text-base font-semibold" style={{ color: `color-mix(in oklab, ${data.color} 70%, var(--ink))` }}>{data.name}</p>
    </div>
  );
});
