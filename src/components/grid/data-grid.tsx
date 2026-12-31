"use client";
import { columnOrderingFeature, columnResizingFeature, columnSizingFeature, columnVisibilityFeature, rowSelectionFeature, tableFeatures, useTable, type ColumnDef } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, Copy, EyeOff, Filter, KeyRound, MoveHorizontal } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { useTerms } from "@/components/db/terms";
import { Checkbox } from "@/components/ui/controls";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { copyText } from "@/lib/clipboard";
import { useMedia } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import type { Cell, ResultColumn, Sort } from "@/shared/browse";
import { typeName } from "@/shared/format";
import { capital } from "@/shared/terms";
import { EMPTY_LAYOUT, type GridLayout } from "@/stores/grid";
import { CellValue, isNumeric } from "./cell";

const features = tableFeatures({ columnSizingFeature, columnResizingFeature, columnOrderingFeature, columnVisibilityFeature, rowSelectionFeature });
type Row = Cell[];
export type Selection = Record<string, true>;

export type GridColumn = ResultColumn & { id: string; key?: "primary" | "foreign"; note?: string };

const ROW = 34;
const HEAD = 40;
const WIDTHS: Record<ResultColumn["family"], number> = { boolean: 96, number: 128, datetime: 184, uuid: 290, enum: 128, json: 260, array: 200, binary: 180, text: 200, other: 160 };

const estimateWidth = (c: GridColumn, rows: Row[], index: number) => {
  let longest = Math.max(c.name.length + 5, Math.min(typeName(c.type).length, 24) * 0.85);
  for (let i = 0; i < Math.min(rows.length, 30); i++) longest = Math.max(longest, Math.min(rows[i][index]?.length ?? 4, 60));
  const fit = longest * (["text", "enum", "boolean"].includes(c.family) ? 7 : 7.6) + 28;
  return Math.round(Math.min(Math.max(fit, 88), c.family === "datetime" ? 176 : Math.max(WIDTHS[c.family], 320)));
};

export type DataGridProps = {
  columns: GridColumn[];
  rows: Row[];
  /** Number shown for the first row. */
  firstRow?: number;
  label: string;
  sort?: Sort[];
  onSort?: (column: string, direction: "asc" | "desc" | null, additive: boolean) => void;
  onFilter?: (column: string) => void;
  layout?: GridLayout;
  onLayout?: (layout: GridLayout) => void;
  selection?: Selection;
  onSelection?: (selection: Selection) => void;
  onOpenCell?: (row: number, column: number) => void;
  onOpenRow?: (row: number) => void;
  onFollow?: (row: number, column: number) => void;
  stale?: boolean;
  empty?: ReactNode;
};

export function DataGrid({
  columns, rows, firstRow = 1, label, sort = [], onSort, onFilter, layout = EMPTY_LAYOUT, onLayout, selection, onSelection, onOpenCell, onOpenRow, onFollow, stale, empty,
}: DataGridProps) {
  const words = useTerms();
  const scroller = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ row: number; col: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  // Touch screens always show the column menu, so its width is reserved.
  const coarse = useMedia("(pointer: coarse)");

  const defs = useMemo<ColumnDef<typeof features, Row>[]>(
    // Sizes come from the first page seen; later pages keep them so columns don't jump.
    () => columns.map((c, i) => ({ id: c.id, accessorFn: (row: Row) => row[i], size: estimateWidth(c, rows, i) + (coarse ? 26 : 0), minSize: 64, maxSize: 1200 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- widths are guessed from the first page and then left alone
    [columns, coarse],
  );
  const byId = useMemo(() => new Map(columns.map((c, index) => [c.id, { ...c, index }])), [columns]);
  const order = useMemo(() => {
    const known = layout.order.filter((id) => byId.has(id));
    return [...known, ...columns.map((c) => c.id).filter((id) => !known.includes(id))];
  }, [layout.order, columns, byId]);

  const table = useTable({
    features,
    columns: defs,
    data: rows,
    getRowId: (_, i) => String(i),
    columnResizeMode: "onChange",
    state: {
      columnOrder: order,
      columnVisibility: useMemo(() => Object.fromEntries(layout.hidden.map((id) => [id, false])), [layout.hidden]),
      columnSizing: layout.widths,
      rowSelection: selection ?? {},
    },
    onColumnSizingChange: (next) => onLayout?.({ ...layout, widths: typeof next === "function" ? next(layout.widths) : next }),
    onRowSelectionChange: (next) => onSelection?.(typeof next === "function" ? next(selection ?? {}) : next),
  });

  const cursorId = useId();
  const visible = table.getVisibleLeafColumns();
  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const gutter = onSelection ? 68 : 48;

  // eslint-disable-next-line react-hooks/incompatible-library -- virtualizers re-render on scroll by design
  const rowVirtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 10, scrollPaddingStart: HEAD + 4, scrollPaddingEnd: 8 });
  const colVirtual = useVirtualizer({ horizontal: true, count: visible.length, getScrollElement: () => scroller.current, estimateSize: (i) => visible[i].getSize(), overscan: 3, scrollPaddingStart: gutter, paddingStart: gutter });
  const sizes = visible.map((c) => c.getSize()).join();
  useEffect(() => colVirtual.measure(), [sizes, colVirtual]);
  // A new page starts at the top.
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); setCursor(null); }, [rows]);

  const move = (row: number, col: number) => {
    const next = { row: Math.max(0, Math.min(rows.length - 1, row)), col: Math.max(0, Math.min(visible.length - 1, col)) };
    setCursor(next);
    rowVirtual.scrollToIndex(next.row);
    colVirtual.scrollToIndex(next.col);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input,button:not([data-cell]),[role=menuitem]") || !rows.length) return;
    const at = cursor ?? { row: 0, col: 0 };
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / ROW) - 2);
    const steps: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [page, 0], PageUp: [-page, 0] };
    if (steps[e.key]) { e.preventDefault(); if (cursor) move(at.row + steps[e.key][0], at.col + steps[e.key][1]); else move(0, 0); }
    else if (e.key === "Home") { e.preventDefault(); move(e.ctrlKey || e.metaKey ? 0 : at.row, 0); }
    else if (e.key === "End") { e.preventDefault(); move(e.ctrlKey || e.metaKey ? rows.length - 1 : at.row, visible.length - 1); }
    else if (cursor && (e.key === "Enter" || (e.key === " " && !onSelection))) { e.preventDefault(); onOpenCell?.(cursor.row, byId.get(visible[cursor.col].id)!.index); }
    else if (cursor && e.key === " " && onSelection) { e.preventDefault(); table.getRow(String(cursor.row)).toggleSelected(); }
    else if (cursor && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c" && !getSelection()?.toString()) {
      e.preventDefault();
      const value = rows[cursor.row][byId.get(visible[cursor.col].id)!.index];
      copyText(value ?? "").then(() => toast.success(value === null ? "There's no value here, so an empty text was copied" : "Value copied"), () => toast.error("The browser blocked copying"));
    }
  };

  const reorder = (id: string, before: string) => {
    if (id === before) return;
    const without = order.filter((x) => x !== id);
    const forward = order.indexOf(id) < order.indexOf(before);
    without.splice(without.indexOf(before) + (forward ? 1 : 0), 0, id);
    onLayout?.({ ...layout, order: without });
  };
  const shift = (id: string, by: -1 | 1) => {
    const neighbour = visible[visible.findIndex((c) => c.id === id) + by];
    if (neighbour) reorder(id, neighbour.id);
  };

  const width = colVirtual.getTotalSize();
  const allSelected = rows.length > 0 && rows.every((_, i) => selection?.[i]);

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label={label}
      aria-rowcount={rows.length + 1}
      aria-colcount={visible.length + 1}
      aria-busy={stale}
      aria-activedescendant={cursor ? cursorId : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="focus-inset relative h-full overflow-auto overscroll-contain bg-panel text-xs"
    >
      <div className="sticky top-0 z-20 border-b border-line-strong bg-canvas" style={{ width: Math.max(width, 0), minWidth: "100%", height: HEAD }} role="row">
        <div className="sticky left-0 z-10 flex h-full items-center border-r border-line bg-canvas px-3" style={{ width: gutter }} role="columnheader" aria-label="Row number">
          {onSelection && <Checkbox checked={allSelected ? true : Object.values(selection ?? {}).some(Boolean) ? "indeterminate" : false} label={`Select all ${words.rows} on this page`}
            onCheckedChange={(v) => onSelection(v ? Object.fromEntries(rows.map((_, i) => [i, true as const])) : {})} />}
        </div>
        {colVirtual.getVirtualItems().map((item) => {
          const column = visible[item.index];
          const meta = byId.get(column.id)!;
          const header = headers[item.index];
          const sorted = sort.find((s) => s.column === meta.name);
          const sortRank = sort.length > 1 && sorted ? sort.indexOf(sorted) + 1 : null;
          return (
            <div
              key={column.id}
              role="columnheader"
              aria-colindex={item.index + 2}
              aria-sort={sorted ? (sorted.desc ? "descending" : "ascending") : undefined}
              draggable={Boolean(onLayout) && !column.getIsResizing()}
              onDragStart={(e) => { setDragging(column.id); e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => { if (dragging) { e.preventDefault(); setDropAt(column.id); } }}
              onDragEnd={() => { setDragging(null); setDropAt(null); }}
              onDrop={(e) => { e.preventDefault(); if (dragging) reorder(dragging, column.id); setDragging(null); setDropAt(null); }}
              className={cn("group absolute top-0 flex h-full items-center border-r border-line", dragging === column.id && "opacity-40", dropAt === column.id && dragging !== column.id && "bg-verdigris-soft")}
              style={{ left: 0, width: column.getSize(), transform: `translateX(${item.start}px)` }}
            >
              <button
                type="button"
                disabled={!onSort}
                onClick={(e) => onSort?.(meta.name, !sorted ? "asc" : sorted.desc ? null : "desc", e.shiftKey)}
                title={`${meta.name}\n${meta.type}${meta.note ? `\n${meta.note}` : ""}`}
                className={cn("focus-inset flex h-full min-w-0 flex-1 flex-col justify-center px-3 text-left disabled:cursor-default pointer-coarse:pr-9", isNumeric(meta.family) && "items-end text-right")}
              >
                <span className="flex min-w-0 max-w-full items-center gap-1.5 text-xs font-medium leading-4 text-ink">
                  {meta.key === "primary" ? <KeyRound aria-label="Primary key" className="size-3 shrink-0 text-copper" /> : meta.key === "foreign" ? <ArrowUpRight aria-label={capital(words.link)} className="size-3 shrink-0 text-verdigris" /> : null}
                  <span className="truncate">{meta.name}</span>
                  {sorted && (sorted.desc ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)}
                  {sortRank && <span className="tnum text-2xs text-ink-3">{sortRank}</span>}
                </span>
                <span className="max-w-full truncate text-2xs leading-3.5 text-ink-3">{typeName(meta.type)}</span>
              </button>
              {onLayout && (
                <Menu>
                  <MenuTrigger asChild>
                    <button type="button" aria-label={`Options for ${meta.name}`} className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded bg-canvas text-ink-3 opacity-0 shadow-[-6px_0_6px_var(--canvas)] hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100">
                      <ChevronDown className="size-3.5" />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="end">
                    {onSort && <><MenuItem onSelect={() => onSort(meta.name, "asc", false)}><ArrowUp /> Sort ascending</MenuItem>
                    <MenuItem onSelect={() => onSort(meta.name, "desc", false)}><ArrowDown /> Sort descending</MenuItem></>}
                    {onFilter && <MenuItem onSelect={() => onFilter(meta.name)}><Filter /> Filter by this column</MenuItem>}
                    <MenuSeparator />
                    <MenuItem disabled={item.index === 0} onSelect={() => shift(column.id, -1)}><ArrowLeft /> Move left</MenuItem>
                    <MenuItem disabled={item.index === visible.length - 1} onSelect={() => shift(column.id, 1)}><ArrowRight /> Move right</MenuItem>
                    <MenuItem onSelect={() => { const { [column.id]: _, ...widths } = layout.widths; onLayout({ ...layout, widths }); }}><MoveHorizontal /> Reset width</MenuItem>
                    <MenuItem onSelect={() => void copyText(meta.name).catch(() => toast.error("The browser blocked copying"))}><Copy /> Copy name</MenuItem>
                    <MenuItem disabled={visible.length === 1} onSelect={() => onLayout({ ...layout, hidden: [...layout.hidden, column.id] })}><EyeOff /> Hide column</MenuItem>
                  </MenuContent>
                </Menu>
              )}
              {onLayout && header && (
                <div
                  onMouseDown={header.getResizeHandler()}
                  onTouchStart={header.getResizeHandler()}
                  onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                  draggable
                  aria-hidden
                  className={cn("absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 hover:after:bg-verdigris", column.getIsResizing() && "after:bg-verdigris")}
                />
              )}
            </div>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <div className="sticky left-0 w-full max-w-[100cqw]">{empty}</div>
      ) : (
        <div className={cn("relative transition-opacity", stale && "opacity-55")} style={{ height: rowVirtual.getTotalSize(), width, minWidth: "100%" }}>
          {rowVirtual.getVirtualItems().map((r) => {
            const picked = Boolean(selection?.[r.index]);
            return (
              <div key={r.key} role="row" aria-rowindex={r.index + 2} aria-selected={onSelection ? picked : undefined}
                className={cn("group/row absolute left-0 top-0 w-full border-b border-line/70 hover:bg-hover", picked && "bg-verdigris-soft hover:bg-verdigris-soft")}
                style={{ height: ROW, transform: `translateY(${r.start}px)` }}
              >
                <div role="rowheader" className="tnum sticky left-0 z-10 flex h-full items-center gap-2 border-r border-line bg-panel px-3 font-mono text-2xs text-ink-3" style={{ width: gutter }}>
                  {onSelection && <Checkbox checked={picked} label={`Select row ${firstRow + r.index}`} onCheckedChange={(v) => { const { [r.index]: _, ...rest } = selection ?? {}; onSelection(v ? { ...rest, [r.index]: true } : rest); }} />}
                  <button type="button" onClick={() => onOpenRow?.(r.index)} disabled={!onOpenRow} title={onOpenRow ? `Open ${words.row}` : undefined} className="focus-inset min-w-0 flex-1 rounded text-right enabled:hover:text-ink enabled:hover:underline">{firstRow + r.index}</button>
                </div>
                {colVirtual.getVirtualItems().map((c) => {
                  const meta = byId.get(visible[c.index].id)!;
                  const value = rows[r.index][meta.index];
                  const focused = cursor?.row === r.index && cursor.col === c.index;
                  return (
                    <div
                      key={c.key}
                      id={focused ? cursorId : undefined}
                      role="gridcell"
                      aria-colindex={c.index + 2}
                      onClick={() => { setCursor({ row: r.index, col: c.index }); scroller.current?.focus({ preventScroll: true }); }}
                      onDoubleClick={() => onOpenCell?.(r.index, meta.index)}
                      className={cn("group/cell absolute top-0 flex h-full items-center overflow-hidden px-3", isNumeric(meta.family) && "justify-end", focused && "z-[5] bg-raised shadow-[inset_0_0_0_1.5px_var(--verdigris)]")}
                      style={{ width: c.size, transform: `translateX(${c.start}px)` }}
                    >
                      <CellValue value={value} family={meta.family} />
                      {meta.key === "foreign" && value !== null && onFollow && (
                        <button type="button" data-cell tabIndex={-1} aria-label={`Open what ${meta.name} points to`} title={`Open referenced ${words.row}`} onClick={(e) => { e.stopPropagation(); onFollow(r.index, meta.index); }}
                          className={cn("absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded bg-raised text-verdigris opacity-0 shadow-lift ring-1 ring-verdigris-line hover:bg-verdigris hover:text-canvas group-hover/cell:opacity-100 pointer-coarse:opacity-100", isNumeric(meta.family) ? "left-1.5" : "right-1.5", focused && "opacity-100")}>
                          <ArrowUpRight className="size-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
