import { Check, X } from "lucide-react";
import { memo } from "react";
import { useTerms } from "@/components/db/terms";
import type { Cell } from "@/shared/browse";
import type { TypeFamily } from "@/shared/metadata";
import { cn } from "@/lib/utils";

export const isNumeric = (family: TypeFamily) => family === "number";

/** Splits a timestamp as databases print it so the date reads first and noise recedes. */
export function splitTimestamp(value: string) {
  const m = /^(\d{4,}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?)?( BC)?$/.exec(value);
  return m ? { date: m[1] + (m[5] ?? ""), time: m[2] ?? "", zone: m[4] === "Z" ? "UTC" : (m[4] ?? "") } : null;
}

/** One value, formatted for scanning. The exact text is always available by opening it. */
export const CellValue = memo(function CellValue({ value, family, wrap }: { value: Cell; family: TypeFamily; wrap?: boolean }) {
  const { nothing } = useTerms();
  if (value === null) return <span className="select-none text-2xs font-medium tracking-wide text-ink-3" aria-label="No value">{nothing}</span>;
  if (value === "") return <span className="select-none text-2xs text-ink-3">empty</span>;
  const flow = wrap ? "whitespace-pre-wrap break-words" : "truncate";
  switch (family) {
    case "boolean":
      // MySQL stores a flag as a small number, which can hold more than yes and no.
      if (value !== "true" && value !== "false") return <span className={cn("tnum font-mono", flow)}>{value}</span>;
      return (
        <span className={cn("inline-flex items-center gap-1", value === "true" ? "text-ink" : "text-ink-3")}>
          {value === "true" ? <Check className="size-3 text-ok" strokeWidth={3} /> : <X className="size-3" strokeWidth={2.5} />}
          {value}
        </span>
      );
    case "datetime": {
      const parts = splitTimestamp(value);
      if (!parts) return <span className={cn("tnum font-mono", flow)}>{value}</span>;
      return <span className={cn("tnum font-mono", flow)}>{parts.date}{parts.time && <span className="text-ink-2"> {parts.time}</span>}{wrap && parts.zone && <span className="text-ink-3"> {parts.zone}</span>}</span>;
    }
    case "enum":
      return <span className="inline-flex h-5 max-w-full items-center truncate rounded-sm bg-active px-1.5">{value}</span>;
    case "number":
      return <span className={cn("tnum font-mono", flow)}>{value}</span>;
    case "uuid": case "json": case "array": case "binary":
      return <span className={cn("font-mono text-ink-2", flow)}>{value}</span>;
    default:
      return <span className={flow}>{value}</span>;
  }
});
