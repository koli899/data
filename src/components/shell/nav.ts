import { Cable, ChartColumn, Compass, History, LayoutDashboard, PencilRuler, Settings, SquareTerminal, Table2, Waypoints, type LucideIcon } from "lucide-react";
import { capital, type Terms } from "@/shared/terms";

export type NavItem = { id: string; label: string; short?: string; icon: LucideIcon; href: (connectionId?: string) => string; needsConnection: boolean };

const db = (path: string) => (id?: string) => (id ? `/db/${id}/${path}` : "/connections");

export const NAV: NavItem[][] = [
  [
    { id: "overview", label: "Overview", icon: LayoutDashboard, href: db("overview"), needsConnection: true },
    { id: "connections", label: "Connections", icon: Cable, href: () => "/connections", needsConnection: false },
  ],
  [
    { id: "explorer", label: "Database Explorer", short: "Explore", icon: Compass, href: db("explorer"), needsConnection: true },
    { id: "tables", label: "Tables", icon: Table2, href: db("tables"), needsConnection: true },
    { id: "relationships", label: "Relationships", short: "Diagram", icon: Waypoints, href: db("relationships"), needsConnection: true },
    { id: "designer", label: "Schema Designer", icon: PencilRuler, href: db("designer"), needsConnection: true },
  ],
  [
    { id: "sql", label: "SQL Playground", short: "SQL", icon: SquareTerminal, href: db("sql"), needsConnection: true },
    { id: "charts", label: "Data Visualization", icon: ChartColumn, href: db("charts"), needsConnection: true },
    { id: "history", label: "Query History", icon: History, href: () => "/history", needsConnection: false },
  ],
];
export const SETTINGS: NavItem = { id: "settings", label: "Settings", icon: Settings, href: () => "/settings", needsConnection: false };
export const ALL_NAV = [...NAV.flat(), SETTINGS];
export const PHONE_TABS = ["overview", "explorer", "relationships", "sql"].map((id) => ALL_NAV.find((n) => n.id === id)!);

/** What a page is called for the database that's open. MongoDB has collections, and no SQL. */
export function navLabel(item: NavItem, words: Terms, short = false): string {
  if (item.id === "tables") return capital(words.tables);
  if (item.id === "sql" && words.query !== "SQL") return short ? "Queries" : "Playground";
  return (short && item.short) || item.label;
}

export const isActive = (item: NavItem, pathname: string) =>
  item.needsConnection ? new RegExp(`^/db/[^/]+/${item.id}(/|$)`).test(pathname) : pathname.startsWith(`/${item.id}`);
