import { ArrowUpRight, KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";

/** The sample database every new account gets. Each table has its real size in kilobytes and its rows. */
export const SAMPLE = [
  { schema: "logistics", color: "var(--series-4)", tables: [["shipment_events", 3512, 28794], ["shipments", 2024, 14397], ["stock_levels", 176, 1146]] },
  { schema: "analytics", color: "var(--series-1)", tables: [["page_events", 5608, 50000], ["exchange_rates", 184, 1802], ["account_lifetime_value", 104, 640]] },
  { schema: "sales", color: "var(--series-5)", tables: [["orders", 5744, 16000], ["order_items", 3640, 40000], ["payments", 1720, 14735], ["reviews", 480, 2594], ["addresses", 184, 896]] },
  { schema: "identity", color: "var(--series-3)", tables: [["memberships", 576, 3598], ["users", 464, 1800], ["user_profiles", 208, 1425], ["accounts", 200, 640]] },
  { schema: "catalog", color: "var(--series-2)", tables: [["lots", 224, 420], ["products", 168, 380], ["product_tags", 128, 1035], ["producers", 48, 60]] },
] as const;

const Frame = ({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) => (
  <div className={cn("flex h-full w-full flex-col overflow-hidden rounded-xl bg-raised text-ink shadow-[0_0_0_1px_var(--line-strong),var(--shadow-lift)]", className)}>
    <div className="flex h-10 shrink-0 items-center border-b border-line px-4 text-sm font-semibold">{title}</div>
    {children}
  </div>
);

export function WholeSlab() {
  return (
    <Frame title="tidewater">
      <div className="flex min-h-0 flex-1 flex-col gap-1 p-4">
        {SAMPLE.map((s) => {
          const total = s.tables.reduce((n, t) => n + t[1], 0);
          return (
            <div key={s.schema} className="flex gap-0.5" style={{ flexGrow: Math.sqrt(total), flexBasis: 0 }}>
              {s.tables.map(([name, kb], i) => (
                <div key={name} className="relative flex min-w-0 items-end overflow-hidden rounded-[3px] px-2 py-1 text-2xs font-medium" style={{ flexGrow: Math.max(kb, total * 0.09), flexBasis: 0, background: `color-mix(in oklab, ${s.color} ${34 - i * 5}%, var(--raised))` }}>
                  <span className="truncate">{name}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

const COLUMNS = [["id", "bigint", "pk"], ["account_id", "integer", "fk"], ["placed_by", "uuid", "fk"], ["ship_to_id", "integer", "fk"], ["status", "order_status", ""], ["currency", "char(3)", ""], ["total", "numeric(12,2)", ""], ["placed_at", "timestamptz", ""]] as const;
const Glyph = ({ kind }: { kind: string }) => (kind === "pk" ? <KeyRound className="size-3.5 text-copper" /> : kind === "fk" ? <ArrowUpRight className="size-3.5 text-verdigris" /> : <span className="mx-[5px] size-1 rounded-full bg-ink-3/50" />);

export function TableSlab() {
  return (
    <Frame title="sales.orders">
      <ul className="flex min-h-0 flex-1 flex-col divide-y divide-line px-4">
        {COLUMNS.map(([name, type, kind]) => (
          <li key={name} className="flex flex-1 items-center gap-2.5 text-sm"><Glyph kind={kind} /><span className={cn(kind === "pk" && "font-medium")}>{name}</span><span className="ml-auto font-mono text-xs text-ink-3">{type}</span></li>
        ))}
      </ul>
    </Frame>
  );
}

const BOXES = [
  { name: "accounts", x: 16, y: 24, color: "var(--series-3)", rows: ["id", "name"] },
  { name: "users", x: 16, y: 176, color: "var(--series-3)", rows: ["id", "email"] },
  { name: "orders", x: 198, y: 88, color: "var(--series-5)", rows: ["id", "account_id", "placed_by"] },
  { name: "order_items", x: 380, y: 24, color: "var(--series-5)", rows: ["order_id", "product_id"] },
  { name: "shipments", x: 380, y: 176, color: "var(--series-4)", rows: ["id", "order_id"] },
];
const LINES = ["M136 72 C168 72 166 150 198 150", "M136 224 C168 224 166 172 198 172", "M318 128 C350 128 348 72 380 72", "M318 128 C350 128 348 246 380 246"];

export function LinksSlab() {
  return (
    <Frame title="Relationships">
      <svg viewBox="0 -4 516 296" className="min-h-0 w-full flex-1" aria-hidden>
        {LINES.map((d) => <path key={d} d={d} fill="none" stroke="var(--verdigris)" strokeWidth="1.6" pathLength={1} className="slab-link" />)}
        {BOXES.map((b) => (
          <g key={b.name} transform={`translate(${b.x} ${b.y})`}>
            <rect width="120" height={41 + b.rows.length * 22} rx="8" fill="var(--raised)" stroke="var(--line-strong)" />
            <path d="M0 28 V8 a8 8 0 0 1 8 -8 h104 a8 8 0 0 1 8 8 V28 Z" fill={`color-mix(in oklab, ${b.color} 18%, var(--raised))`} />
            <text x="10" y="18.5" fontSize="12" fontWeight="600" fill="var(--ink)">{b.name}</text>
            {b.rows.map((r, i) => <text key={r} x="10" y={50 + i * 22} fontSize="11.5" fill="var(--ink-2)">{r}</text>)}
          </g>
        ))}
      </svg>
    </Frame>
  );
}

const ROWS = [["1", "cancelled", "EUR", "346.91"], ["2", "delivered", "EUR", "690.79"], ["3", "delivered", "EUR", "1411.89"], ["4", "delivered", "EUR", "15.22"], ["5", "delivered", "EUR", "484.36"], ["6", "delivered", "EUR", "1169.99"], ["7", "delivered", "EUR", "283.08"], ["8", "delivered", "GBP", "326.43"]];
export function RowsSlab() {
  return (
    <Frame title="16,000 records">
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_1.4fr_1fr_1.2fr] text-xs">
        {["id", "status", "currency", "total"].map((h) => <span key={h} className={cn("flex items-center border-b border-line bg-canvas px-4 font-medium text-ink-2", h === "total" && "justify-end")}>{h}</span>)}
        {ROWS.flatMap((r) => r.map((v, i) => <span key={r[0] + i} className={cn("flex items-center border-b border-line px-4", i === 1 ? "" : "tnum font-mono", i === 3 && "justify-end")}>{v}</span>))}
      </div>
    </Frame>
  );
}
