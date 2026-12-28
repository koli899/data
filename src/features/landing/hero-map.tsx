"use client";
import { Pointer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/shared/format";

type Name = keyof typeof TABLES;
type Table = { schema: string; color: string; x: number; y: number; rows: number; size: string; columns: string[]; sample: string[][] };

const [LOGISTICS, SALES, IDENTITY, CATALOG] = ["var(--series-4)", "var(--series-5)", "var(--series-3)", "var(--series-2)"];
/** Ten tables of the sample database with their first rows, copied from it. Positions are percentages. */
const TABLES = {
  users: { schema: "identity", color: IDENTITY, x: 17, y: 17, rows: 1800, size: "464 KB", columns: ["id", "full_name", "email"], sample: [["24c9e15e…", "Tomas Eriksen", "tomas.eriksen1@…"], ["7e58d63b…", "Kavya Tanaka", "kavya.tanaka2@…"], ["92877af7…", "Dana Kovac", "dana.kovac3@…"], ["3f02ebe3…", "Bruno Costa", "bruno.costa4@…"], ["0a791842…", "Dana Tanaka", "dana.tanaka5@…"]] },
  accounts: { schema: "identity", color: IDENTITY, x: 17, y: 50, rows: 640, size: "200 KB", columns: ["id", "name", "kind", "country"], sample: [["1", "Saltmarsh Kitchen", "retailer", "GB"], ["2", "Copper Provisions", "retailer", "NL"], ["3", "Kestrel Roasters", "roaster", "JP"], ["4", "Lantern Market", "distributor", "JP"], ["5", "Quayside Trading", "roaster", "DE"]] },
  addresses: { schema: "sales", color: SALES, x: 17, y: 87, rows: 896, size: "184 KB", columns: ["id", "account_id", "line1", "city"], sample: [["1", "1", "48 Market Square", "Osaka"], ["2", "2", "198 Harbour Way", "Bristol"], ["3", "3", "148 Station Street", "Toronto"], ["4", "4", "28 Market Square", "Portland"], ["5", "5", "137 Harbour Way", "Lyon"]] },
  products: { schema: "catalog", color: CATALOG, x: 50, y: 17, rows: 380, size: "168 KB", columns: ["id", "sku", "name", "price"], sample: [["1", "CF-00001", "Low Water Filter", "15.59"], ["2", "CF-00002", "Night Ferry…", "22.32"], ["3", "CF-00003", "Anchor Decaf", "15.56"], ["4", "CF-00004", "Driftwood Reserve", "31.19"], ["5", "CF-00005", "Sea Glass Espresso", "12.19"]] },
  orders: { schema: "sales", color: SALES, x: 50, y: 50, rows: 16000, size: "5.6 MB", columns: ["id", "account_id", "status", "total"], sample: [["1", "92", "cancelled", "346.91"], ["2", "160", "delivered", "690.79"], ["3", "538", "delivered", "1411.89"], ["4", "296", "delivered", "15.22"], ["5", "247", "delivered", "484.36"]] },
  shipments: { schema: "logistics", color: LOGISTICS, x: 50, y: 87, rows: 14397, size: "2.0 MB", columns: ["id", "order_id", "status", "tracking_code"], sample: [["1", "4709", "delivered", "BC9C8C705927"], ["2", "6206", "delivered", "1B84C4CEE2B8"], ["3", "7184", "delivered", "0E674A918EBC"], ["4", "8491", "delivered", "AE4503EC3DA3"], ["5", "11224", "delivered", "EE89223A2B62"]] },
  reviews: { schema: "sales", color: SALES, x: 83, y: 17, rows: 2594, size: "480 KB", columns: ["id", "product_id", "rating", "body"], sample: [["1", "7", "2", "NULL"], ["2", "339", "4", "NULL"], ["3", "111", "4", "A little dark…"], ["4", "139", "5", "A little dark…"], ["5", "372", "4", "A little dark…"]] },
  order_items: { schema: "sales", color: SALES, x: 83, y: 40, rows: 40000, size: "3.6 MB", columns: ["order_id", "product_id", "quantity", "unit_price"], sample: [["1", "352", "1", "19.46"], ["1", "247", "15", "24.40"], ["2", "16", "11", "19.16"], ["2", "102", "13", "17.67"], ["2", "99", "8", "31.29"]] },
  payments: { schema: "sales", color: SALES, x: 83, y: 63.5, rows: 14735, size: "1.7 MB", columns: ["id", "order_id", "method", "amount"], sample: [["1", "4709", "credit_terms", "213.97"], ["2", "6206", "credit_terms", "356.41"], ["3", "7184", "card", "95.94"], ["4", "8491", "card", "679.47"], ["5", "11224", "card", "304.86"]] },
  shipment_events: { schema: "logistics", color: LOGISTICS, x: 83, y: 87, rows: 28794, size: "3.4 MB", columns: ["id", "shipment_id", "status", "location"], sample: [["1", "1", "packed", "Melbourne"], ["2", "1", "in_transit", "Melbourne"], ["3", "2", "packed", "Portland"], ["4", "2", "in_transit", "Portland"], ["5", "3", "packed", "Melbourne"]] },
} satisfies Record<string, Table>;
const NAMES = Object.keys(TABLES) as Name[];

/** Every foreign key between those ten, from the table that holds it to the table it points at. */
const KEYS: [Name, Name][] = [
  ["orders", "accounts"], ["orders", "users"], ["orders", "addresses"], ["addresses", "accounts"], ["order_items", "orders"], ["order_items", "products"],
  ["payments", "orders"], ["reviews", "products"], ["reviews", "users"], ["shipments", "orders"], ["shipment_events", "shipments"],
];
const path = ([from, to]: [Name, Name]) => {
  const a = TABLES[from], b = TABLES[to];
  if (a.x === b.x) return `M${a.x} ${a.y} L${b.x} ${b.y}`;
  if (a.y === b.y && Math.abs(a.x - b.x) > 40) return `M${a.x} ${a.y} C${a.x - 6} -3 ${b.x + 6} -3 ${b.x} ${b.y}`; // Over the table between them.
  const middle = (a.x + b.x) / 2;
  return `M${a.x} ${a.y} C${middle} ${a.y} ${middle} ${b.y} ${b.x} ${b.y}`;
};

/** What plays once before anyone touches it, ending where it started. */
const TOUR: Name[] = ["products", "users", "shipments", "orders"];

/** A working miniature of the diagram: pick a table to light up its keys and read its first rows. */
export function HeroMap() {
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Name>("orders");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (touched || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let seen = false;
    let step = 0;
    const watch = new IntersectionObserver(([e]) => { seen = e.isIntersecting; }, { threshold: 0.5 });
    watch.observe(root.current!);
    const timer = setInterval(() => {
      if (!seen || document.hidden || root.current?.matches(":hover, :focus-within")) return;
      setPicked(TOUR[step++]);
      if (step === TOUR.length) clearInterval(timer);
    }, 3200);
    return () => { clearInterval(timer); watch.disconnect(); };
  }, [touched]);

  const pick = (name: Name) => { setTouched(true); setPicked(name); };
  const table: Table = TABLES[picked];
  const pointsTo = KEYS.filter(([from]) => from === picked).map(([, to]) => to);
  const pointedBy = KEYS.filter(([, to]) => to === picked).map(([from]) => from);
  const near = new Set<Name>([picked, ...pointsTo, ...pointedBy]);

  return (
    <div ref={root} role="group" aria-label="Try the diagram" className="flex flex-col overflow-hidden rounded-xl bg-raised shadow-pop lg:h-[30rem] xl:aspect-[6/5] xl:h-auto">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4 text-xs">
        <span className="font-semibold">tidewater</span><span className="text-ink-2">sample database</span>
        <span className="ml-auto flex items-center gap-1.5 text-ink-2"><Pointer className="size-3.5" aria-hidden /> Pick a table</span>
      </div>
      <div className="relative h-64 bg-canvas sm:h-96 lg:h-auto lg:min-h-64 lg:flex-1">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
          {KEYS.map((key) => {
            const lit = key.includes(picked);
            return <path key={key.join()} d={path(key)} fill="none" vectorEffect="non-scaling-stroke" stroke={lit ? "var(--verdigris)" : "var(--line-strong)"} strokeWidth={lit ? 1.75 : 1} strokeDasharray={lit ? "6 4" : undefined} className={cn("transition-[stroke] duration-300", lit && "animate-[edge-flow_1.1s_linear_infinite]")} />;
          })}
        </svg>
        {NAMES.map((name) => {
          const t = TABLES[name];
          return (
            <button key={name} type="button" aria-pressed={name === picked} onClick={() => pick(name)}
              style={{ left: `${t.x}%`, top: `${t.y}%`, "--c": t.color } as React.CSSProperties}
              className={cn("absolute flex h-9 w-[30%] sm:h-13 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-md bg-raised px-2 text-left text-2xs font-medium shadow-[0_0_0_1px_var(--line-strong),var(--shadow-lift)] transition-[box-shadow,color,background-color] duration-300 hover:shadow-[0_0_0_1.5px_var(--ink-3)] sm:w-[27%] sm:gap-2 sm:px-2.5 sm:text-xs",
                name === picked && "bg-[color-mix(in_oklab,var(--c)_16%,var(--raised))] shadow-[0_0_0_2px_var(--verdigris)] hover:shadow-[0_0_0_2px_var(--verdigris)]", !near.has(name) && "text-ink-3")}>
              <span className={cn("h-4 w-[3px] shrink-0 sm:h-7 rounded-full bg-[var(--c)] transition-opacity duration-300", !near.has(name) && "opacity-40")} /><span className="min-w-0"><span className="block truncate">{name}</span><span className="tnum hidden truncate text-2xs font-normal text-ink-2 sm:block">{formatNumber(t.rows)} rows</span></span>
            </button>
          );
        })}
      </div>
      <div aria-live={touched ? "polite" : "off"} className="border-t border-line">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 pb-2 pt-3">
          <p className="text-sm"><span className="text-ink-2">{table.schema}.</span><span className="font-semibold">{picked}</span></p>
          <p className="tnum text-xs text-ink-2">{formatNumber(table.rows)} rows, {table.size}</p>
          <p className="w-full truncate text-xs text-ink-2 sm:ml-auto sm:w-auto">{pointsTo.length ? `Points to ${pointsTo.join(", ")}` : `Used by ${pointedBy.join(", ")}`}</p>
        </div>
        <table className="w-full table-fixed text-left text-xs">
          <caption className="sr-only">The first rows of {table.schema}.{picked}</caption>
          <thead><tr className="border-y border-line bg-canvas text-ink-2">{table.columns.map((c) => <th key={c} scope="col" className="h-7 truncate px-4 font-medium max-sm:px-2.5">{c}</th>)}</tr></thead>
          <tbody>{table.sample.map((row, n) => <tr key={row.join()} className={cn("border-t border-line first:border-0", n > 2 && "hidden sm:max-lg:table-row")}>{row.map((v, i) => <td key={i} className={cn("h-8 truncate px-4 max-sm:px-2.5", /^[\d.]+$/.test(v) && "tnum font-mono", v === "NULL" && "text-2xs text-ink-3")}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
